# Opening the VIN Central demo from your computer

The demo runs on the GPU server 10.36.0.14, over the company VPN. When it is opened on the network (`tools/demo/go-live.sh`),
just open http://10.36.0.14:8080 and sign in. Until then it is reachable only through an SSH tunnel, as below.
Your key can open this one tunnel and nothing else (no shell, no other ports).

## One-time setup (you)

1. Make a key (Mac / Linux Terminal, or Windows 10/11 PowerShell, which has ssh built in):

       ssh-keygen -t ed25519 -C "your-name"

   Press Enter for the default file. A passphrase is recommended.
2. Send the PUBLIC key to the demo owner. It is the file ending in `.pub`:
   - Mac / Linux: `~/.ssh/id_ed25519.pub`
   - Windows: `C:\Users\<you>\.ssh\id_ed25519.pub`

   Never send the file without `.pub`: that is your private key.
3. The demo owner gives you a VIN Central login (email + password) for your role, and the server account name
   (`<account>` below).

## Every time

1. Connect the VPN.
2. Open the tunnel and leave the window open. It prints nothing, which is normal:

       ssh -N -L 18080:127.0.0.1:8080 <account>@10.36.0.14

   The first time, answer `yes` to the host-key question.
3. Open http://localhost:18080 in your browser and sign in.

If the VPN drops, run step 2 again. If port 18080 is busy on your computer, use another number on the left
(`-L 18081:127.0.0.1:8080`) and open http://localhost:18081.

## For the demo owner

Give access (paste the person's `.pub` line in place of PUBLIC_KEY; one line per person):

    ssh $VIN_HOST 'echo "restrict,port-forwarding,permitopen=\"127.0.0.1:8080\",command=\"/bin/false\" PUBLIC_KEY" >> ~/.ssh/authorized_keys'

Create their login in VIN Central: Admin > Users > new user, role expert (or admin). Everyone gets their own login.

Remove access: delete their line from `~/.ssh/authorized_keys` on the server (it ends with their name) and
disable their user in Admin > Users.

Tested 2026-10-21: with this key line, the tunnel to the demo works, a shell is refused, and a tunnel to any
other port is refused ("administratively prohibited").
