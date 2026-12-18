// backsAIde Rechner-Agent for Windows: the symbol in the notification area. It starts the agent
// (node.exe backsaide-server.cjs rechner start) without a window, watches it and offers pairing and the settings.
// 9.1.2: installing and removing is done by a normal installer (Inno Setup, rechner-setup.iss), not by this program:
// a program that copies itself to AppData, writes Autostart and starts its copy is what security suites call a
// dropper (Kaspersky PDM:Trojan.Win32.Generic, Microsoft Wacatac.B!ml), and so was the VBS/PowerShell chain of 7.4
// to 9.1.1. Built with the C# compiler of the .NET Framework that ships with Windows (C# 5): scripts/build-rechner.mjs.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Forms;

[assembly: System.Reflection.AssemblyTitle("backsAIde Rechner")]
[assembly: System.Reflection.AssemblyProduct("backsAIde")]
[assembly: System.Reflection.AssemblyCompany("backsAIde")]
[assembly: System.Reflection.AssemblyDescription("backsAIde Rechner-Agent: Symbol im Infobereich")]
[assembly: System.Reflection.AssemblyVersion("0.0.0.0")]

namespace BacksAIde.Rechner
{
    public sealed class PairText
    {
        public string Url, Host, Code, Pin, Ausweis, Text;
    }

    public static class Pairing
    {
        static readonly Regex Control = new Regex("[\\x00-\\x08\\x0b\\x0c\\x0e-\\x1f\\x7f]");
        static readonly Regex CodeRe = new Regex("^[A-Za-z0-9][A-Za-z0-9-]{3,19}$", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);
        static readonly Regex AusweisRe = new Regex("^ausweis:([A-Za-z0-9_-]{43})$", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);
        static readonly Regex PinRe = new Regex("^[A-Za-z0-9_-]{43}$", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);

        /// The pairing text from backsAIde: "backsAIde-Rechner <address> <code> [<fingerprint>] [ausweis:<identity>]".
        /// Null when anything looks wrong. The address is reduced to scheme://host[:port]: no user part before "@", no
        /// path, query or fragment, https only (http only on this computer, for tests).
        public static PairText Parse(string text)
        {
            if (string.IsNullOrEmpty(text)) return null;
            if (Control.IsMatch(text)) return null;
            string[] parts = Regex.Split(text.Trim(), "\\s+");
            if (parts.Length < 3 || parts.Length > 5 || !string.Equals(parts[0], "backsAIde-Rechner", StringComparison.OrdinalIgnoreCase)) return null;
            Uri u;
            if (!Uri.TryCreate(parts[1], UriKind.Absolute, out u)) return null;
            string host = u.Host;
            bool local = string.Equals(host, "localhost", StringComparison.OrdinalIgnoreCase) || host == "127.0.0.1" || host == "[::1]";
            if (!(u.Scheme == "https" || (u.Scheme == "http" && local))) return null;
            if (u.UserInfo.Length > 0 || u.AbsolutePath != "/" || u.Query.Length > 0 || u.Fragment.Length > 0 || parts[1].IndexOf('@') >= 0) return null;
            string code = parts[2];
            if (!CodeRe.IsMatch(code)) return null;
            string pin = "", ausweis = "";
            for (int i = 3; i < parts.Length; i++)
            {
                Match m = AusweisRe.Match(parts[i]);
                if (m.Success) { if (ausweis.Length > 0) return null; ausweis = m.Groups[1].Value; }
                else if (PinRe.IsMatch(parts[i])) { if (pin.Length > 0) return null; pin = parts[i]; }
                else return null;
            }
            PairText p = new PairText();
            p.Url = u.Scheme + "://" + u.Authority; p.Host = u.Authority; p.Code = code; p.Pin = pin; p.Ausweis = ausweis; p.Text = text.Trim();
            return p;
        }

        /// Arguments for "rechner koppeln". Commands on this PC stay blocked unless the box was ticked (8.2, D3).
        public static List<string> Args(PairText p, bool allowCommands)
        {
            List<string> a = new List<string> { "rechner", "koppeln", p.Url, p.Code };
            if (p.Pin.Length > 0) { a.Add("--pin"); a.Add(p.Pin); }
            if (p.Ausweis.Length > 0) { a.Add("--ausweis"); a.Add(p.Ausweis); }
            if (allowCommands) { a.Add("--erlauben"); a.Add("Bash,PowerShell,Monitor"); }
            return a;
        }

        /// Is any command tool blocked in the stored list? A missing or unreadable list counts as blocked (8.2.1, 8.6.0).
        public static bool CommandsBlocked(string json)
        {
            try
            {
                Dictionary<string, object> j = new JavaScriptSerializer().Deserialize<Dictionary<string, object>>(json);
                object b;
                if (j != null && j.TryGetValue("blocked", out b) && b != null)
                {
                    System.Collections.IEnumerable list = b as System.Collections.IEnumerable;
                    if (list == null || b is string) return true;
                    foreach (object o in list)
                    {
                        string s = o as string;
                        if (s == "Bash" || s == "PowerShell" || s == "Monitor") return true;
                    }
                    return false;
                }
            }
            catch { }
            return true;
        }
    }

    public static class Program
    {
        public const string Title = "backsAIde Rechner";
        public const string ServerOffMark = "nicht nach dem Aufwecken";
        // 9.1.2: the words the agent writes when the server is locked (agent.ts SERVER_LOCKED_MARK).
        public const string ServerLockedMark = "Server ist gesperrt";
        public const string CommandsMenu = "Claude darf auf diesem PC Befehle ausführen (PowerShell und Bash)";
        /// The installer (rechner-setup.iss) sets this event to end the symbol and its agent before an update or removal.
        public const string QuitEvent = "Local\\backsAIdeRechnerQuit";

        public static string Dir { get { return Path.GetDirectoryName(Application.ExecutablePath); } }
        public static string Startup { get { return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Startup), "backsAIde Rechner.lnk"); } }
        public static string Log { get { return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "backsAIde-Rechner.log"); } }
        public static string CfgDir { get { return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "backsAIde-Rechner"); } }
        public static bool Paired { get { return File.Exists(Path.Combine(CfgDir, "rechner.json")); } }

        /// One name per installation folder (a test copy beside the real one does not collide).
        public static string FolderKey(string dir)
        {
            byte[] h = SHA1.Create().ComputeHash(Encoding.UTF8.GetBytes(dir.TrimEnd('\\').ToLowerInvariant()));
            return BitConverter.ToString(h).Replace("-", "").Substring(0, 12);
        }

        public static bool Ask(string text)
        {
            return MessageBox.Show(text, Title, MessageBoxButtons.YesNo, MessageBoxIcon.Question) == DialogResult.Yes;
        }

        public static void Info(string text, MessageBoxIcon icon)
        {
            MessageBox.Show(text, Title, MessageBoxButtons.OK, icon);
        }

        /// One command line argument in quotes. Security review 9.1.2: quotes are dropped and trailing backslashes doubled
        /// (Windows rules), so no value can end the quotes early, even a folder ending in "\".
        public static string Quote(string s)
        {
            string v = s.Replace("\"", "");
            int n = 0;
            while (n < v.Length && v[v.Length - 1 - n] == '\\') n++;
            return "\"" + v + new string('\\', n) + "\"";
        }

        /// Where the installer keeps the Autostart shortcut while "Mit Windows starten" is off.
        public static string StartupOff { get { return Path.Combine(CfgDir, "Autostart aus", "backsAIde Rechner.lnk"); } }

        /// The agent and Claude must run with the rights of the person: refused only when someone chose "Als Administrator
        /// ausführen" while the user account control is on. With the user account control off, every program of an
        /// administrator runs with full rights and there is no other way, so that is allowed.
        public static bool Elevated()
        {
            try
            {
                bool admin = new System.Security.Principal.WindowsPrincipal(System.Security.Principal.WindowsIdentity.GetCurrent()).IsInRole(System.Security.Principal.WindowsBuiltInRole.Administrator);
                if (!admin) return false;
                object lua = Microsoft.Win32.Registry.GetValue("HKEY_LOCAL_MACHINE\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Policies\\System", "EnableLUA", 1);
                return !(lua is int) || (int)lua != 0;
            }
            catch { return false; }
        }

        [STAThread]
        static void Main(string[] args)
        {
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            if (Elevated())
            {
                Info("Bitte ohne „Als Administrator ausführen“ starten. Der Agent und Claude sollen nur mit deinen normalen Rechten laufen.", MessageBoxIcon.Warning);
                return;
            }
            bool created;
            using (Mutex m = new Mutex(true, "Local\\backsAIdeRechnerTray-" + FolderKey(Dir), out created))
            {
                if (!created) return;
                Application.Run(new Tray());
            }
        }
    }

    public sealed class NodeResult { public int Code; public string Text; }

    static class Agent
    {
        public static string Node(string dir)
        {
            string own = Path.Combine(dir, "node\\node.exe");
            return File.Exists(own) ? own : null;
        }

        /// The agent program with `args` (already quoted), in its folder, without a window; null when Node.js is missing.
        public static ProcessStartInfo Psi(string dir, string args)
        {
            string node = Node(dir);
            if (node == null) return null;
            ProcessStartInfo psi = new ProcessStartInfo(node, Program.Quote(Path.Combine(dir, "backsaide-server.cjs")) + " " + args);
            psi.WorkingDirectory = dir; psi.UseShellExecute = false; psi.CreateNoWindow = true;
            return psi;
        }

        /// A short agent command (koppeln, werkzeuge, trennen) without a window; its output is the answer.
        public static NodeResult RunNode(string dir, List<string> args)
        {
            NodeResult r = new NodeResult();
            StringBuilder a = new StringBuilder();
            foreach (string s in args) a.Append(a.Length > 0 ? " " : "").Append(Program.Quote(s));
            ProcessStartInfo psi = Psi(dir, a.ToString());
            if (psi == null) { r.Code = -1; r.Text = "Node.js fehlt. Bitte das Paket neu installieren."; return r; }
            psi.RedirectStandardOutput = true; psi.RedirectStandardError = true;
            psi.StandardOutputEncoding = Encoding.UTF8; psi.StandardErrorEncoding = Encoding.UTF8;
            using (Process p = Process.Start(psi))
            {
                System.Threading.Tasks.Task<string> err = p.StandardError.ReadToEndAsync();
                string o = p.StandardOutput.ReadToEnd();
                p.WaitForExit();
                r.Code = p.ExitCode; r.Text = (o + err.Result).Trim();
            }
            return r;
        }
    }

    sealed class Tray : ApplicationContext
    {
        readonly string dir = Program.Dir;
        readonly NotifyIcon tray = new NotifyIcon();
        readonly ContextMenuStrip menu = new ContextMenuStrip();
        readonly System.Windows.Forms.Timer timer = new System.Windows.Forms.Timer();
        readonly Icon iconOn, iconOff;
        ToolStripItem itemStatus, itemPair, itemLog, itemRestart, itemStop, itemUnpair, itemExit;
        ToolStripMenuItem itemAuto, itemCommands;
        Process agent; bool stopping; int fails; bool offShown; bool lockedShown;
        // 9.1.13: the agent ended with exit code 3 (the server refused or revoked its key): no more restarts until a new pairing
        // or "Neu starten" (it once started again every few seconds, 18.12.2026).
        const int ExitPair = 3; bool needsPair;
        static int ExitCodeOf(Process p) { try { return p.ExitCode; } catch { return -1; } }
        readonly EventWaitHandle quit;
        const string WarnEnd = "Laufende Claude-Sitzungen auf diesem Rechner werden dabei beendet. Fortfahren?";

        public Tray()
        {
            iconOn = DotIcon(Color.FromArgb(110, 86, 207));
            iconOff = DotIcon(Color.FromArgb(140, 138, 148));
            tray.Icon = iconOff; tray.Text = Program.Title; tray.Visible = true;
            itemStatus = menu.Items.Add("Status wird geprüft …"); itemStatus.Enabled = false;
            menu.Items.Add(new ToolStripSeparator());
            itemPair = menu.Items.Add("Koppeln …");
            itemLog = menu.Items.Add("Protokoll öffnen");
            itemRestart = menu.Items.Add("Neu starten");
            itemStop = menu.Items.Add("Agent anhalten");
            itemAuto = new ToolStripMenuItem("Mit Windows starten"); itemAuto.CheckOnClick = true; itemAuto.Checked = File.Exists(Program.Startup);
            menu.Items.Add(itemAuto);
            itemCommands = new ToolStripMenuItem(Program.CommandsMenu);
            menu.Items.Add(itemCommands);
            itemUnpair = menu.Items.Add("Entkoppeln …");
            menu.Items.Add(new ToolStripSeparator());
            itemExit = menu.Items.Add("Beenden");
            tray.ContextMenuStrip = menu;

            itemPair.Click += delegate { ShowPairDialog(); };
            itemLog.Click += delegate { if (File.Exists(Program.Log)) Process.Start(Path.Combine(Environment.SystemDirectory, "notepad.exe"), Program.Quote(Program.Log)); };
            itemRestart.Click += delegate { if (Program.Ask(WarnEnd)) RestartAgent(); };
            itemStop.Click += delegate { if (Program.Ask(WarnEnd)) { stopping = true; StopAgent(); } };
            itemAuto.CheckedChanged += delegate { SetAutostart(itemAuto.Checked); };
            menu.Opening += delegate { itemAuto.Checked = File.Exists(Program.Startup); bool p = Program.Paired; itemCommands.Enabled = p; itemCommands.Checked = p && !CommandsBlocked(); };
            itemCommands.Click += delegate { SetCommands(!itemCommands.Checked); };
            itemUnpair.Click += delegate
            {
                if (!Program.Ask("Diesen Rechner von backsAIde trennen? Der Server widerruft seine Schlüssel. " + WarnEnd)) return;
                stopping = true; StopAgent();
                Program.Info(Agent.RunNode(dir, new List<string> { "rechner", "trennen" }).Text, MessageBoxIcon.Information);
            };
            itemExit.Click += delegate { if (Program.Ask("Agent und Symbol beenden? " + WarnEnd)) Quit(); };
            tray.MouseClick += delegate(object s, MouseEventArgs e) { if (e.Button == MouseButtons.Left) tray.ShowBalloonTip(5000, Program.Title, LastStatus(), ToolTipIcon.Info); };

            // The installer asks this symbol to end (with its agent) before an update or removal, instead of killing it.
            quit = new EventWaitHandle(false, EventResetMode.AutoReset, Program.QuitEvent);
            Thread w = new Thread(delegate() { quit.WaitOne(); try { menu.BeginInvoke(new MethodInvoker(Quit)); } catch { } });
            w.IsBackground = true; w.Start();
            menu.CreateControl();
            IntPtr unused = menu.Handle;

            if (!Program.Paired) tray.ShowBalloonTip(8000, Program.Title, "Noch nicht gekoppelt. In backsAIde „Rechner für den Agenten“ wählen, Koppel-Text kopieren, dann hier Rechtsklick › Koppeln …", ToolTipIcon.Info);
            StartAgent();
            timer.Interval = 5000;
            timer.Tick += delegate { Tick(); };
            timer.Start();
        }

        static Icon DotIcon(Color c)
        {
            Bitmap bmp = new Bitmap(16, 16);
            using (Graphics g = Graphics.FromImage(bmp))
            {
                g.SmoothingMode = System.Drawing.Drawing2D.SmoothingMode.AntiAlias;
                using (SolidBrush b = new SolidBrush(c)) g.FillEllipse(b, 0, 0, 15, 15);
                using (Font f = new Font("Segoe UI", 7.5f, FontStyle.Bold)) g.DrawString("b", f, Brushes.White, 2.5f, 0.5f);
            }
            return Icon.FromHandle(bmp.GetHicon());
        }

        void Quit()
        {
            stopping = true; StopAgent();
            timer.Stop(); tray.Visible = false;
            ExitThread();
        }

        bool AgentAlive()
        {
            try { return agent != null && !agent.HasExited; } catch { return false; }
        }

        void StartAgent()
        {
            if (AgentAlive() || !Program.Paired) return;
            // No console, no cmd: the agent writes its output to the log itself (--protokoll, 9.1.2) and ends when this
            // symbol is gone (--symbol), so it never outlives it and the symbol never has to look for other processes.
            ProcessStartInfo psi = Agent.Psi(dir, "rechner start --protokoll " + Program.Quote(Program.Log) + " --symbol " + Process.GetCurrentProcess().Id);
            if (psi == null) { tray.ShowBalloonTip(8000, Program.Title, "Node.js fehlt. Bitte backsAIde Rechner neu installieren.", ToolTipIcon.Error); return; }
            try { agent = Process.Start(psi); } catch (Exception e) { agent = null; tray.ShowBalloonTip(8000, Program.Title, "Der Agent startet nicht: " + e.Message, ToolTipIcon.Error); }
        }

        void StopAgent()
        {
            if (AgentAlive()) { try { agent.Kill(); agent.WaitForExit(3000); } catch { } }
            agent = null;
        }

        void RestartAgent()
        {
            stopping = true; StopAgent(); Thread.Sleep(800); stopping = false; fails = 0; needsPair = false; StartAgent();
        }

        // The log lines that say how the agent is doing; the server marks come from the agent (agent.ts).
        static readonly Regex StatusLine = new Regex("Verbunden|getrennt|Fehler|Sitzung|abgelehnt|nimmt|nicht erreichbar|" + Regex.Escape(Program.ServerLockedMark), RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);
        long logSeen = -1; DateTime logTime; string logStatus = "Läuft.";

        string LastStatus()
        {
            if (!Program.Paired) return "Noch nicht gekoppelt.";
            if (!File.Exists(Program.Log)) return "Startet …";
            try
            {
                // Read again only when the log changed (it is looked at every 5 seconds).
                FileInfo fi = new FileInfo(Program.Log);
                if (fi.Length == logSeen && fi.LastWriteTimeUtc == logTime) return logStatus;
                logSeen = fi.Length; logTime = fi.LastWriteTimeUtc; logStatus = "Läuft.";
                List<string> lines = new List<string>();
                using (FileStream fs = new FileStream(Program.Log, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete))
                {
                    long start = Math.Max(0, fs.Length - 16384);
                    fs.Seek(start, SeekOrigin.Begin);
                    using (StreamReader r = new StreamReader(fs, Encoding.UTF8))
                    {
                        string l;
                        while ((l = r.ReadLine()) != null) lines.Add(l);
                    }
                }
                for (int i = lines.Count - 1; i >= Math.Max(0, lines.Count - 40); i--) if (StatusLine.IsMatch(lines[i])) { logStatus = lines[i]; break; }
            }
            catch { logSeen = -1; }
            return logStatus;
        }

        bool CommandsBlocked()
        {
            try { return Pairing.CommandsBlocked(File.ReadAllText(Path.Combine(Program.CfgDir, "rechner.json"), Encoding.UTF8)); }
            catch { return true; }
        }

        void SetCommands(bool allow)
        {
            string q = allow
                ? "Claude darf dann auf diesem PC Befehle ausführen (Programme starten, bauen, Git, Skripte), sobald eine Sitzung aus dem Cockpit läuft. Jede Sitzung fragt weiter nach dem Code deiner Authenticator-App. Einschalten?"
                : "Befehle für Claude auf diesem PC wieder sperren?";
            if (!Program.Ask(q)) return;
            NodeResult r = Agent.RunNode(dir, new List<string> { "rechner", "werkzeuge", allow ? "--erlauben" : "--sperren", "Bash,PowerShell,Monitor" });
            if (r.Code != 0) { Program.Info(r.Text, MessageBoxIcon.Warning); return; }
            tray.ShowBalloonTip(5000, Program.Title, allow ? "Claude darf ab der nächsten Sitzung auf diesem PC Befehle ausführen." : "Befehle für Claude auf diesem PC sind ab der nächsten Sitzung gesperrt.", ToolTipIcon.Info);
        }

        void SetAutostart(bool on)
        {
            try
            {
                // The shortcut was made by the installer; it is only moved, never written here (see rechner-setup.iss).
                string from = on ? Program.StartupOff : Program.Startup, to = on ? Program.Startup : Program.StartupOff;
                if (File.Exists(to)) return;
                if (!File.Exists(from)) { Program.Info("Die Verknüpfung fehlt. Bitte backsAIde Rechner neu installieren und dabei „Mit Windows starten“ wählen.", MessageBoxIcon.Warning); return; }
                Directory.CreateDirectory(Path.GetDirectoryName(to));
                File.Move(from, to);
            }
            catch (Exception e) { Program.Info(e.Message, MessageBoxIcon.Warning); }
        }

        bool Pair(PairText p, bool allowCommands)
        {
            NodeResult r = Agent.RunNode(dir, Pairing.Args(p, allowCommands));
            if (r.Code == 0)
            {
                fails = 0; stopping = false;
                // The code is used up, but it should not stay in the clipboard either.
                try { if (Clipboard.GetText().Trim() == p.Text) Clipboard.Clear(); } catch { }
                tray.ShowBalloonTip(6000, Program.Title, "Gekoppelt. Claude-Sitzungen aus dem Cockpit laufen jetzt auf diesem Rechner.", ToolTipIcon.Info);
                // 7.5.1: a running agent still holds the old pairing; stop it before it starts again.
                RestartAgent();
                return true;
            }
            Program.Info(r.Text, MessageBoxIcon.Warning);
            return false;
        }

        void ShowPairDialog()
        {
            using (Form f = new Form())
            {
                f.Text = "backsAIde Rechner koppeln"; f.StartPosition = FormStartPosition.CenterScreen; f.FormBorderStyle = FormBorderStyle.FixedDialog;
                f.MaximizeBox = false; f.MinimizeBox = false; f.ClientSize = new Size(480, 290); f.TopMost = true;
                f.Font = new Font("Segoe UI", 9.5f);
                Label hint = new Label(); hint.Text = "In backsAIde: Menü › Schlüssel › Gerät verbinden › „Rechner für den Agenten“ und „Koppel-Text kopieren“. Dann hier einfügen (Strg+V)."; hint.SetBounds(14, 10, 452, 40);
                TextBox box = new TextBox(); box.SetBounds(14, 54, 452, 24);
                Label who = new Label(); who.SetBounds(14, 92, 452, 64); who.Font = new Font("Segoe UI", 11f, FontStyle.Bold);
                Label warn = new Label(); warn.SetBounds(14, 158, 452, 40);
                warn.Text = "Nur verbinden, wenn das genau die Adresse deines eigenen backsAIde-Servers ist. Dieser Server kann danach Claude auf diesem Rechner starten.";
                CheckBox commands = new CheckBox(); commands.SetBounds(14, 202, 452, 36); commands.Checked = false;
                commands.Text = "Claude darf auf diesem PC Befehle ausführen (PowerShell und Bash). Ohne Haken bleibt das gesperrt.";
                Button ok = new Button(); ok.Text = "Verbinden"; ok.SetBounds(286, 248, 86, 30); ok.DialogResult = DialogResult.OK; ok.Enabled = false;
                Button no = new Button(); no.Text = "Abbrechen"; no.SetBounds(380, 248, 86, 30); no.DialogResult = DialogResult.Cancel;
                EventHandler update = delegate
                {
                    PairText p = Pairing.Parse(box.Text);
                    if (p != null) { who.Text = "Server: " + p.Host; who.ForeColor = Color.FromArgb(85, 64, 185); ok.Enabled = true; }
                    else if (box.Text.Trim().Length > 0) { who.Text = "Das ist kein gültiger Koppel-Text."; who.ForeColor = Color.FromArgb(180, 40, 50); ok.Enabled = false; }
                    else { who.Text = ""; ok.Enabled = false; }
                };
                box.TextChanged += update;
                f.Controls.AddRange(new Control[] { hint, box, who, warn, commands, ok, no }); f.AcceptButton = ok; f.CancelButton = no;
                // A copied pairing text is filled in, but still only used after "Verbinden".
                try { string clip = Clipboard.GetText(); if (clip != null && clip.Trim().StartsWith("backsAIde-Rechner ") && clip.Length < 300) box.Text = clip.Trim(); } catch { }
                update(null, EventArgs.Empty);
                if (f.ShowDialog() == DialogResult.OK)
                {
                    PairText p = Pairing.Parse(box.Text);
                    if (p != null) Pair(p, commands.Checked);
                }
            }
        }

        void Once(bool hit, ref bool shown, string text)
        {
            if (!hit) { shown = false; return; }
            if (!shown) { shown = true; tray.ShowBalloonTip(10000, Program.Title, text, ToolTipIcon.Warning); }
        }

        // Every 5 seconds: icon and status, restart a crashed agent (three quick tries, then one a minute, never give up).
        void Tick()
        {
            bool alive = AgentAlive();
            itemUnpair.Enabled = Program.Paired;
            if (alive)
            {
                tray.Icon = iconOn; tray.Text = "backsAIde Rechner: läuft";
                string st = LastStatus();
                itemStatus.Text = st.Length > 120 ? st.Substring(0, 120) + " …" : st;
                itemStop.Enabled = true; fails = 0;
                // 8.5.0: the agent woke the server and it still does not answer. 9.1.2: the server restarted and waits for a
                // sign-in. Each said once, until the state is over.
                Once(st.Contains(Program.ServerOffMark), ref offShown, "Dein backsAIde-Server antwortet nicht, auch nicht nach dem Aufwecken. Er ist vermutlich ganz aus oder ohne Netz. Der Agent versucht es weiter.");
                Once(st.Contains(Program.ServerLockedMark), ref lockedShown, "Dein backsAIde-Server ist gesperrt (zum Beispiel nach einem Neustart). Bitte einmal in backsAIde anmelden, dann verbindet sich der Agent von selbst.");
                return;
            }
            if (agent != null && !stopping && !needsPair && ExitCodeOf(agent) == ExitPair)
            {
                needsPair = true;
                tray.ShowBalloonTip(10000, Program.Title, "Der Server nimmt diesen Rechner nicht mehr an. Bitte über das Symbol neu koppeln.", ToolTipIcon.Warning);
            }
            agent = null;
            tray.Icon = iconOff; tray.Text = "backsAIde Rechner: aus";
            itemStop.Enabled = false;
            if (!Program.Paired) { itemStatus.Text = "Noch nicht gekoppelt: „Koppeln …“ wählen."; return; }
            if (stopping) { itemStatus.Text = "Angehalten. „Neu starten“ startet ihn wieder."; return; }
            if (needsPair) { itemStatus.Text = "Vom Server abgelehnt: bitte neu koppeln (Protokoll zeigt den Grund)."; return; }
            fails++;
            // The agent itself ended (it keeps running while the server is away or locked since 8.4.2/9.1.2).
            if (fails > 3)
            {
                itemStatus.Text = "Server nicht erreichbar. Neuer Versuch jede Minute.";
                if (fails == 4) tray.ShowBalloonTip(8000, Program.Title, "Der Server ist nicht erreichbar (nach einem Neustart erst einmal in backsAIde anmelden). Der Agent versucht es jede Minute neu.", ToolTipIcon.Warning);
                if (fails % 12 != 0) return;
            }
            StartAgent();
        }
    }
}
