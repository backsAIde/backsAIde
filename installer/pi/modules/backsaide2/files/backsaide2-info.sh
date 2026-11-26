#!/bin/sh
# Shows the state of the backsAIde service, the address and the last DynDNS/certificate result.
echo "Dienst:"; systemctl is-active backsaide2
echo "Adresse:"; cat /etc/backsaide/domain 2>/dev/null
echo "Zertifikat bis:"; openssl x509 -enddate -noout -in /etc/backsaide/tls/fullchain.pem 2>/dev/null
echo "DynDNS:"; /opt/kistengeist/bin/kistengeist-ddns status 2>/dev/null
