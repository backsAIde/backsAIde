// backsAIde Windows service (own code). The installer compiles this file on the target computer with the C# compiler of the
// .NET Framework (csc.exe, part of Windows), so no foreign or unsigned program file is shipped.
// It runs as the virtual account NT SERVICE\backsAIde, starts the server (Node.js) and keeps it running: the server ends itself
// after an update and is started again here; if a new program does not start three times in a row, the previous one is put back.
// Settings come from service.conf next to the program (written by the installer, readable by the service, writable only by admins).
//   backsaide-service.exe            run as a Windows service (started by the service manager)
//   backsaide-service.exe --console  run in the foreground (tests)
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.ServiceProcess;
using System.Text;
using System.Threading;

namespace BacksAIde
{
    public class Service : ServiceBase
    {
        private Thread worker;
        private volatile bool stopping;
        private Process child;
        private readonly object gate = new object();
        private string node, program, log, data;
        private readonly Dictionary<string, string> env = new Dictionary<string, string>();

        public Service()
        {
            ServiceName = "backsAIde";
            CanStop = true;
            CanShutdown = true;
            AutoLog = true;
        }

        // A job object that ends every process in it when the service process goes away, even after a hard kill:
        // so no server is left behind holding the port (the service manager then starts a fresh one).
        [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] private static extern IntPtr CreateJobObject(IntPtr attrs, string name);
        [DllImport("kernel32.dll")] private static extern bool SetInformationJobObject(IntPtr job, int cls, ref ExtendedLimits info, int size);
        [DllImport("kernel32.dll")] private static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);

        [StructLayout(LayoutKind.Sequential)]
        private struct BasicLimits { public long PerProcessUserTimeLimit, PerJobUserTimeLimit; public uint LimitFlags; public UIntPtr MinimumWorkingSetSize, MaximumWorkingSetSize; public uint ActiveProcessLimit; public UIntPtr Affinity; public uint PriorityClass, SchedulingClass; }
        [StructLayout(LayoutKind.Sequential)]
        private struct IoCounters { public ulong a, b, c, d, e, f; }
        [StructLayout(LayoutKind.Sequential)]
        private struct ExtendedLimits { public BasicLimits Basic; public IoCounters Io; public UIntPtr ProcessMemoryLimit, JobMemoryLimit, PeakProcessMemoryUsed, PeakJobMemoryUsed; }

        private static readonly IntPtr Job = MakeJob();

        private static IntPtr MakeJob()
        {
            IntPtr job = CreateJobObject(IntPtr.Zero, null);
            if (job == IntPtr.Zero) return job;
            var info = new ExtendedLimits();
            info.Basic.LimitFlags = 0x2000; // JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
            SetInformationJobObject(job, 9, ref info, Marshal.SizeOf(typeof(ExtendedLimits)));
            return job;
        }

        public static int Main(string[] args)
        {
            var s = new Service();
            if (args.Length > 0 && args[0] == "--console")
            {
                s.Load();
                Console.CancelKeyPress += delegate (object o, ConsoleCancelEventArgs e) { e.Cancel = true; s.Halt(); };
                s.Loop();
                return 0;
            }
            ServiceBase.Run(s);
            return 0;
        }

        private void Load()
        {
            string conf = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "service.conf");
            foreach (string raw in File.ReadAllLines(conf, Encoding.UTF8))
            {
                string line = raw.Trim();
                if (line.Length == 0 || line[0] == '#') continue;
                int i = line.IndexOf('=');
                if (i < 1) continue;
                string k = line.Substring(0, i), v = line.Substring(i + 1);
                if (k == "node") node = v;
                else if (k == "program") program = v;
                else if (k == "log") log = v;
                else if (k.StartsWith("env.")) env[k.Substring(4)] = v;
            }
            if (node == null || program == null || log == null || !env.TryGetValue("BSA_DATA", out data))
                throw new InvalidOperationException("service.conf incomplete (node, program, log, env.BSA_DATA)");
        }

        protected override void OnStart(string[] args)
        {
            // A missing or broken service.conf stops the start with an error (shown by the service manager), instead of a crash loop.
            Load();
            stopping = false;
            worker = new Thread(Loop);
            worker.IsBackground = true;
            worker.Start();
        }

        protected override void OnStop() { Halt(); }

        protected override void OnShutdown() { Halt(); }

        private void Halt()
        {
            stopping = true;
            lock (gate)
            {
                if (child != null)
                {
                    try { if (!child.HasExited) child.Kill(); } catch (Exception) { }
                }
            }
            if (worker != null && worker != Thread.CurrentThread) worker.Join(15000);
        }

        private void Loop()
        {
            while (!stopping)
            {
                try
                {
                    Rotate(log);
                    Rotate(log + ".err");
                    Rollback();
                    if (!File.Exists(node) || !File.Exists(program))
                    {
                        Append(log + ".err", "backsaide-service: missing " + (File.Exists(node) ? program : node) + "; the service stops. Run the installer again.");
                        stopping = true;
                        if (!Environment.UserInteractive) new Thread(delegate () { Stop(); }).Start();
                        break;
                    }
                    if (!CheckSignature())
                    {
                        Append(log + ".err", "backsaide-service: the program has no valid signature of the rights holder and is not started; the service stops. Run the installer again.");
                        stopping = true;
                        if (!Environment.UserInteractive) new Thread(delegate () { Stop(); }).Start();
                        break;
                    }
                    RunOnce();
                }
                catch (Exception e)
                {
                    Append(log + ".err", "backsaide-service: " + e.Message);
                }
                for (int i = 0; i < 30 && !stopping; i++) Thread.Sleep(100);
            }
        }

        /// After an update the server writes meta\update-pending ("version", "starts"). Three failed starts: back to the previous program.
        private void Rollback()
        {
            string marker = Path.Combine(Path.Combine(data, "meta"), "update-pending");
            if (!File.Exists(marker)) return;
            string[] lines = File.ReadAllLines(marker);
            int n = 0;
            if (lines.Length >= 2) int.TryParse(lines[1].Trim(), out n);
            n++;
            string version = lines.Length > 0 ? lines[0].Trim() : "?";
            if (n > 3 && File.Exists(program + ".prev"))
            {
                Back();
                File.Delete(marker);
                Append(log + ".err", "backsaide-service: update to " + version + " did not start, went back to the previous program");
            }
            else
            {
                File.WriteAllLines(marker, new string[] { version, n.ToString() });
            }
        }

        /// Puts the previous program back, with its signed manifest.
        private void Back()
        {
            // Both files first, then both deletes: a crash in between still leaves a matching pair.
            bool man = File.Exists(program + ".prev.manifest.json");
            File.Copy(program + ".prev", program, true);
            if (man) File.Copy(program + ".prev.manifest.json", program + ".manifest.json", true);
            File.Delete(program + ".prev");
            if (man) File.Delete(program + ".prev.manifest.json");
        }

        /// Before every start: the program must carry the rights holder's signature. The check and the public key lie in
        /// the folder of this service (bin, read-only for the service account), so the service cannot change them.
        private bool CheckSignature()
        {
            if (Signed(program)) return true;
            if (File.Exists(program + ".prev") && Signed(program + ".prev"))
            {
                Back();
                Append(log + ".err", "backsaide-service: the program had no valid signature; went back to the previous signed program");
                return true;
            }
            return false;
        }

        private bool Signed(string file)
        {
            string bin = AppDomain.CurrentDomain.BaseDirectory;
            // Version floor from the installer: older signed releases are refused too.
            string floor = File.Exists(Path.Combine(bin, "min-version")) ? File.ReadAllText(Path.Combine(bin, "min-version")).Trim() : "";
            var psi = new ProcessStartInfo(node, Q(Path.Combine(bin, "verify-release.cjs")) + " " + Q(file + ".manifest.json") + " " + Q(file) + " " + Q(Path.Combine(bin, "update-public-key.pem")) + " \"\" " + Q(floor));
            psi.UseShellExecute = false;
            psi.CreateNoWindow = true;
            psi.RedirectStandardOutput = true;
            psi.RedirectStandardError = true;
            using (var p = Process.Start(psi))
            {
                string why = p.StandardError.ReadToEnd();
                p.StandardOutput.ReadToEnd();
                if (!p.WaitForExit(120000)) { try { p.Kill(); } catch (Exception) { } return false; }
                if (p.ExitCode != 0) Append(log + ".err", "backsaide-service: " + why.Trim());
                return p.ExitCode == 0;
            }
        }

        private static string Q(string s) { return "\"" + s + "\""; }

        private static void Rotate(string file)
        {
            if (!File.Exists(file)) return;
            string old = file + ".old";
            if (File.Exists(old)) File.Delete(old);
            File.Move(file, old);
        }

        private static void Append(string file, string text)
        {
            try { File.AppendAllText(file, DateTime.Now.ToString("s") + " " + text + Environment.NewLine); } catch (Exception) { }
        }

        private void RunOnce()
        {
            var psi = new ProcessStartInfo(node, "\"" + program + "\"");
            psi.UseShellExecute = false;
            psi.CreateNoWindow = true;
            psi.RedirectStandardOutput = true;
            psi.RedirectStandardError = true;
            psi.StandardOutputEncoding = Encoding.UTF8;
            psi.StandardErrorEncoding = Encoding.UTF8;
            psi.WorkingDirectory = Path.GetDirectoryName(program);
            foreach (KeyValuePair<string, string> kv in env) psi.EnvironmentVariables[kv.Key] = kv.Value;
            using (var outW = new StreamWriter(log, true, new UTF8Encoding(false)))
            using (var errW = new StreamWriter(log + ".err", true, new UTF8Encoding(false)))
            {
                outW.AutoFlush = true;
                errW.AutoFlush = true;
                var p = new Process();
                p.StartInfo = psi;
                p.OutputDataReceived += delegate (object o, DataReceivedEventArgs e) { if (e.Data != null) lock (outW) outW.WriteLine(e.Data); };
                p.ErrorDataReceived += delegate (object o, DataReceivedEventArgs e) { if (e.Data != null) lock (errW) errW.WriteLine(e.Data); };
                lock (gate)
                {
                    if (stopping) return;
                    p.Start();
                    if (Job != IntPtr.Zero) AssignProcessToJobObject(Job, p.Handle);
                    child = p;
                }
                p.BeginOutputReadLine();
                p.BeginErrorReadLine();
                p.WaitForExit();
                lock (gate) child = null;
                p.Dispose();
            }
        }
    }
}
