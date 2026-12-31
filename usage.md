# Use Parcel MCP

Parcel MCP lets Claude, Claude Code or ChatGPT look up and add deliveries in the [Parcel](https://parcelapp.net) app. You run your own copy, so your Parcel key stays in your own Cloudflare account.

Setup has two parts: run the server, then connect an agent to it.

## Before you start

You need:

- **Parcel Premium.** Only Premium users can make an API key, the code that lets another program read your deliveries. Make one at [web.parcelapp.net](https://web.parcelapp.net).
- **A Cloudflare account.** Cloudflare runs the server. Its [free plan](https://developers.cloudflare.com/workers/platform/pricing/) includes the storage the server uses.
- **Three programs.** Install [Git](https://git-scm.com/downloads), [Bun](https://bun.sh) and [Node.js](https://nodejs.org) 22.19 or later.
- **A Mac or Linux terminal.** On Windows, use [WSL](https://learn.microsoft.com/windows/wsl/install), which runs Linux inside Windows.

Parcel's terms do not cover hosted services. Run this for your own Parcel account.

## Download the code

```sh
git clone https://github.com/TannerBarcelos/parcel-mcp.git
cd parcel-mcp
bun install
```

## Run it on your computer

1. Copy the example settings files.

   ```sh
   cp workers/mcp/.dev.vars.example workers/mcp/.dev.vars
   cp workers/auth/.dev.vars.example workers/auth/.dev.vars
   ```

2. Create a secret, a random value that lets the server label your data without showing your key. Put that value in `workers/auth/.dev.vars` as `ACCOUNT_ID_SECRET`.

   ```sh
   openssl rand -base64 32
   ```

3. Generate the Worker types, then start both servers. The MCP server listens on port 8787. The sign-in server listens on port 8788.

   ```sh
   bun run types
   bun run dev
   ```

4. Check that the MCP server is up.

   ```sh
   curl http://localhost:8787/health
   ```

   You should see `{"ok":true}`.

The local server address is `http://localhost:8787/mcp`. Claude Code can add it with:

```sh
claude mcp add --transport http parcel-dev http://localhost:8787/mcp
```

## Publish it on Cloudflare

Do this if you want a public address that Claude or ChatGPT can reach.

1. Sign in to Cloudflare. This command opens a page in your browser.

   ```sh
   bunx wrangler login
   ```

2. Find your subdomain, the name that comes before `.workers.dev` in your server's address. In the [Cloudflare dashboard](https://dash.cloudflare.com), open **Workers & Pages** and look for **Your subdomain**.

3. Put your subdomain in the settings files. Change `YOUR-SUBDOMAIN` to your own before you run this.

   ```sh
   perl -pi -e 's/[\w-]+(?=\.workers\.dev)/YOUR-SUBDOMAIN/g' workers/auth/wrangler.jsonc workers/mcp/wrangler.jsonc
   ```

4. Create the storage for sign-ins. This command also saves the storage's ID in the settings file.

   ```sh
   bunx wrangler kv namespace create OAUTH_KV --binding OAUTH_KV -c workers/auth/wrangler.jsonc
   ```

5. Save the secret on the auth Worker. Run this once. A new secret resets saved deliveries and request counts.

   ```sh
   openssl rand -base64 32 | bunx wrangler secret put ACCOUNT_ID_SECRET -c workers/auth/wrangler.jsonc
   ```

   The command says that it is creating a Worker, a program that runs on Cloudflare. That is expected.

6. Publish the server. You can ignore a warning that the Worker was last updated by the script API. If Wrangler refuses because the auth Worker does not exist yet, deploy the auth Worker once, then run this again.

   ```sh
   bun run deploy
   ```

7. Check that it works. Use your own subdomain here too.

   ```sh
   curl https://parcel-mcp.YOUR-SUBDOMAIN.workers.dev/health
   ```

   You should see `{"ok":true}`. A new address can take a few minutes to start working.

This is the server address you give to Claude or ChatGPT:

```text
https://parcel-mcp.YOUR-SUBDOMAIN.workers.dev/mcp
```

## Connect Claude

These steps work on the web and in the desktop app. On a Team or Enterprise plan, an Owner has to add the connector first.

1. Open [Customize > Connectors](https://claude.ai/customize/connectors).
2. Select **Add custom connector**. If you see only **Add**, select that first.
3. Paste your server address and select **Add**.
4. If your server's sign-in page doesn't open, select **Connect**.
5. Paste your Parcel API key. To let Claude read deliveries but not add them, clear **Also let it add packages to Parcel**.
6. Select **Connect**.

To test it, start a new chat and ask "What packages are arriving today?"

## Connect Claude Code

1. Add the server, with your own address.

   ```sh
   claude mcp add --transport http --scope user parcel https://parcel-mcp.YOUR-SUBDOMAIN.workers.dev/mcp
   ```

2. Sign in. Paste your Parcel API key on the page that opens.

   ```sh
   claude mcp login parcel
   ```

3. Check the connection. You should see `Connected` next to `parcel`.

   ```sh
   claude mcp list
   ```

## Connect ChatGPT

These steps follow [OpenAI's guide](https://developers.openai.com/api/docs/guides/custom-mcp-server). The server passes a test that copies ChatGPT's sign-in, but it has not been confirmed in ChatGPT itself.

[OpenAI lists](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt) the Pro, Business, Enterprise and Edu plans for this, on the web only. On Pro, ChatGPT can read your deliveries but can't add one. On the other plans, an admin may have to add the server.

1. Open [ChatGPT Plugins](https://chatgpt.com/plugins).
2. Select the plus button, then **Add custom MCP server**.
3. Enter `Parcel` as the name.
4. Under **Connection**, paste your server address.
5. For authentication, choose **OAuth**, which lets you sign in on your own server's page.
6. Read the risk warning. If you accept it, select **I understand and want to continue**.
7. Select **Create as a plugin**.
8. When your server's sign-in page opens, paste your Parcel API key and select **Connect**.
9. Install the plugin, then start a new chat.
10. Type `@`, select **Parcel** and ask "What packages are arriving today?"

If ChatGPT reports a 403 error, your server is refusing requests from chatgpt.com. Allow them and publish again:

```sh
perl -pi -e "s/= \['localhost'/= ['chatgpt.com', 'localhost'/" workers/mcp/src/index.ts
bun run deploy
```

## Keep it working

Each connection lasts 30 days. After that, connect again with your Parcel API key.
