# Self-hosting checks for a home network

Start with the symptom you can reproduce. Run the check from the device that
has the problem. A successful request on the server can take a different
route from a phone on Wi-Fi.

| What you see | First check |
| --- | --- |
| A browser sometimes warns about a fallback certificate on Wi-Fi | [Compare local DNS answers and the certificate](#certificate-warning-on-wi-fi) |
| Documents open but chat says it is offline | [Check the signed-in account](#documents-work-but-chat-fails) |
| An admin confirms permissions but the change disappears | [Check the backend connection to Keycloak](#permissions-will-not-save) |
| Several phone extensions stop working together | [Check the shared connection from the phone system](#phone-extensions-stop-working) |

**Replace the examples before running commands.** The example router is
`192.0.2.1`, the application server is `192.0.2.10` and the phone system
is `192.0.2.20`. Use your own hostnames, addresses, ports and dialplan context.
Keep a copy of settings you change. Avoid posting cookies, tokens, call IDs,
account details or full logs in support requests.

## Certificate warning on Wi-Fi

A home router can answer a public name with a local address. This is called
**split DNS**. A browser can also ask for IPv6 addresses and connection
settings. Check all three on a laptop using the same Wi-Fi as the phone.
On Ubuntu, `dig` comes with `dnsutils`.

```sh
for type in A AAAA HTTPS; do
  dig @192.0.2.1 chat.example.com "$type" +noall +comments +answer
done
curl --resolve chat.example.com:443:192.0.2.10 -sS -o /dev/null \
  -w 'Local HTTP %{http_code}\n' https://chat.example.com/
curl -sS -o /dev/null -w 'Normal HTTP %{http_code}\n' https://chat.example.com/
```

The first curl command goes straight to the local server while keeping the
correct hostname for certificate verification. The second uses normal name
resolution. A valid certificate followed by HTTP 502 means the web proxy
answered but could not get a usable response from its upstream service.
Check that service and its port. If the direct certificate check fails,
check the nginx virtual host, certificate names, chain and expiry first.
Never bypass a certificate warning to sign in.

| Record | For a local service using only IPv4 |
| --- | --- |
| A | The server's local IPv4 address |
| AAAA | No answer data unless you also serve the site over local IPv6 |
| HTTPS (type 65) | No answer data unless you supply compatible local settings |

A local A record alongside public AAAA records or public HTTPS hints can
send different clients down different paths. For example, a public provider
can advertise **Encrypted Client Hello (ECH)** settings that the local web
server cannot use. This is one possible cause of a fallback certificate
warning. DNS answers alone cannot prove which connection the browser chose.
See [Cloudflare's ECH explanation](https://developers.cloudflare.com/ssl/edge-certificates/ech/).

### Keep only the intended names local on OpenWrt

First create or verify a local address entry for each name. Each service can
live on its own machine. On the router, check for unsaved DHCP changes and
existing rules before adding anything. Resolve pending edits first because
`uci commit dhcp` saves the whole package.

```sh
uci changes dhcp
uci show dhcp | grep -F 'chat.example.com'
```

For a single dnsmasq instance with the local address already in place, add
the following rule **once**. Restarting dnsmasq briefly interrupts DNS on
the network. Repeat only for other names that should stay local.

```sh
uci add_list 'dhcp.@dnsmasq[0].server=/chat.example.com/'
uci commit dhcp
/etc/init.d/dnsmasq restart
```

The empty upstream tells dnsmasq to use local data for that name and its
descendants. A rule for the entire domain would also hide public-only services
from clients using this router. Public DNS stays unchanged. See the
[dnsmasq manual](https://thekelleys.org.uk/dnsmasq/docs/dnsmasq-man.html)
and [OpenWrt DNS settings](https://openwrt.org/docs/guide-user/base-system/dhcp).

**Verify** by running the three queries again. Empty results should show
`NOERROR` with zero answers. Wait for cached answers to expire, then retry
on Wi-Fi and cellular data. If only one device still fails, check its VPN,
Private DNS, browser secure DNS and hosts file. They can bypass router DNS.

**Undo** only a rule you added in this procedure.

```sh
uci del_list 'dhcp.@dnsmasq[0].server=/chat.example.com/'
uci commit dhcp
/etc/init.d/dnsmasq restart
```

## Documents work but chat fails

Older builds can show “Chat is offline” even when the server denied access.
In the browser's Network tab or the web server access log, compare the
requests from the **same device and account** at the time of failure.

| Result | What to do |
| --- | --- |
| No HTTP response | Check connectivity, name resolution and certificate errors. |
| `/v1/auth/me` returns 401 | Sign in again and retry. |
| `/v1/auth/me` returns 200 but `/v1/chat/sessions` returns 403 | Look for `missing_capability` and `chat` in the response. Ask an administrator to check **Admin → People**. |
| Chat returns 5xx | Match the time and request path with backend and proxy errors. |

If the account should have chat, select **chat** and **Confirm permissions**.
Reload the user record. Have that person sign in again and open chat. A
successful request from another account tells you nothing about this grant.

## Permissions will not save

A successful login tests only the first path below. An admin can manage
users remotely through the application while the identity provider's own
administration console stays private.

```text
Browser → public sign-in page → application
Admin browser → application → Keycloak admin API
```

If a user update returns **502**, look for `role chat lookup 403` in the
backend log. Check nginx's error log at the same time. An entry saying
`access forbidden by rule` for that role request means nginx refused it
before Keycloak saw it. A change in DNS or a hosts file can cause a request
from the same computer to arrive through its LAN address instead of loopback.

1. In **Admin → Overview**, check **Keycloak administration**. “Off” means
   no service account is configured. See [identity setup](IDENTITY_AND_ROLES.md).
2. For the bundled host-network backend and local Keycloak, set
   `KC_ADMIN_BASE_URL=http://127.0.0.1:18080` in the backend's `.env`.
   Keep the public `OIDC_ISSUER` unchanged. Inside a separate container,
   loopback points to that container itself. Choose the
   [correct address for your network](DEPLOYMENT.md#keep-keycloak-administration-private).
3. With the project's Linux container setup, run `./startup.sh rebuild` from
   the repository root when no calls or chats are active. A plain restart
   keeps the old container environment. Older builds need the updated
   application code for this setting and the Overview check.
4. Open Overview again. A passing check proves the service account can read
   the chat role. Retry the failed save and verify it as described above.
   If reads work but writes fail, check the service account's role assignment
   permissions. Keep the proxy's admin restrictions in place.

To roll back, restore the previous setting and recreate the backend. Leaving
the setting blank uses the public issuer again. Failed saves are never replayed.

## Phone extensions stop working

The phone system (PBX) sends audio over a separate TCP connection called
AudioSocket. A working website and an enabled line do not test that connection.
For the [phone setup](PHONE_LINES.md), reserve a stable local address and set
these values in the backend environment before creating the container.

```dotenv
PHONE_AUDIOSOCKET_LISTEN=192.0.2.10:9092
PHONE_AUDIOSOCKET_ALLOW=192.0.2.20
```

On the application server, make one test call and check the same time window.

```sh
ss -lnt 'sport = :9092'
sudo ufw status numbered
sudo journalctl -k --since '10 minutes ago' | grep 'UFW BLOCK' | grep 'DPT=9092'
```

- **No listener** — Check that the server already had its LAN address at
  startup. Look for `The phone listener is off` in the backend log. Correct
  the address or allow list and recreate the backend after editing `.env`.
- **Listener present** — A matching block with the PBX source address,
  server destination and TCP port confirms the firewall dropped the request.
  Missing log entries alone prove little because logging can be disabled.
- **Connection reaches the app** — Check the active Asterisk route with
  `asterisk -rx 'dialplan show 810@from-phone'` on the PBX. Compare the
  destination and line UUID with **Admin → Phone lines**. Each extension
  needs its own matching line ID.

If Ubuntu's firewall (UFW) is blocking the PBX, preview the rule first.
Confirm the addresses and check for earlier deny rules before applying it.

```sh
sudo ufw --dry-run allow in proto tcp from 192.0.2.20 to 192.0.2.10 port 9092
sudo ufw allow in proto tcp from 192.0.2.20 to 192.0.2.10 port 9092
sudo ufw status numbered
```

Keep AudioSocket private. The application allow list and host firewall both
need to permit the PBX. Avoid opening this port to the internet.
Call each extension again and confirm both the greeting and a new call entry.
If the rule was added for testing only, remove that exact rule with
`sudo ufw delete allow in proto tcp from 192.0.2.20 to 192.0.2.10 port 9092`.
See [Ubuntu's firewall guide](https://ubuntu.com/os/docs/latest/how-to/security/firewalls/).
