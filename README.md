<p align="center">
  <img src="docs/vedastro-mcp.webp" width="760" alt="VedAstro MCP connects AI assistants to Vedic astrology tools">
</p>

# VedAstro MCP Server

Connect an AI assistant to the VedAstro API for Vedic horoscope readings, Kuta compatibility, Chaldean numerology, planetary transits, Dasa periods, birth-time estimation, and horary. The open-source adapter implements MCP and calls the VedAstro API for calculations.

**Quick start** · [Try online](#try-online) · [Run locally](#run-locally) · [Tool catalog](#tool-catalog) · [VedAstro API](https://vedastro.org/API.html)

| Option | Setup | Access |
| --- | --- | --- |
| 🌐 Hosted free | Paste the public MCP URL into your AI client. | All tools. Five tool calls per minute per source IP. No account, key, or download. |
| 💻 Local free | Run the adapter with Node.js. | All tools. Five upstream REST requests per minute on the VedAstro free tier. No key required. |
| 🔑 Subscription | Use the protected connector or set a key for the local adapter. | Subscriber access under the [VedAstro API plan](https://vedastro.org/API.html). |

## Try online

**MCP server URL**

```text
https://mcp-vedastro.zaishi.net/api/mcp/public
```

1. In a client that supports remote MCP, add a server called **VedAstro**.
2. Paste the URL. Choose **Streamable HTTP** and **No authentication** if the client asks.
3. Enable VedAstro in a conversation and try this prompt.

> Use VedAstro to calculate the Chaldean name number for “Example Studio”.

**ChatGPT on the web:** Open **Plugins**, choose **+ → Add custom MCP server**, paste the URL, and choose **No authentication**. Create and install the plugin, then enable it in a chat. Your account or workspace must allow custom MCP servers. [ChatGPT setup guide](https://developers.openai.com/api/docs/guides/custom-mcp-server)

**Claude:** Open **Customize → Connectors**, add a custom connector, and paste the URL. Choose **No sign in** if prompted, then enable the connector in chat. A managed workspace may require an owner to add it. [Claude setup guide](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp)

**VS Code:** Paste this into `.vscode/mcp.json`, save the file, and start the server from VS Code. If the file already has servers, add only the `vedastro` entry under `servers`. [VS Code setup guide](https://code.visualstudio.com/docs/agent-customization/mcp-servers)

```json
{
  "servers": {
    "vedastro": {
      "type": "http",
      "url": "https://mcp-vedastro.zaishi.net/api/mcp/public"
    }
  }
}
```

![MCP Inspector configured with the VedAstro public URL and Streamable HTTP](docs/hosted-setup.png)

![MCP Inspector showing a successful Chaldean numerology call for Example Studio](docs/numerology-result.png)

## Run locally

Use Node.js 22 or newer. Clone the repository or download and extract the source ZIP from GitHub.

```sh
git clone https://github.com/VedAstro/Vedic-Astrology-AI-MCP-Server.git
cd Vedic-Astrology-AI-MCP-Server
npm ci
npm run build
```

Configure your MCP client to launch `node` with the **absolute path** to `dist/src/stdio.js` from that checkout. The process communicates over standard input and output. Start it through your client.

For example, in VS Code:

```json
{
  "servers": {
    "vedastro-local": {
      "type": "stdio",
      "command": "node",
      "args": ["C:/path/to/Vedic-Astrology-AI-MCP-Server/dist/src/stdio.js"]
    }
  }
}
```

Use a path such as `/Users/you/projects/Vedic-Astrology-AI-MCP-Server/dist/src/stdio.js` on macOS or Linux. Leave `VEDASTRO_API_KEY` unset for the free API tier. If you subscribe, provide the key as `VEDASTRO_API_KEY` in the client’s local secret or environment settings. Remote subscribers can use the [protected connector setup](https://vedastro.org/MCPServerApp.html#quick-connect) at `https://mcp-vedastro.zaishi.net/api/mcp`.

Run `npm test` to build the adapter and verify MCP discovery and API key forwarding.

## Tool catalog

| MCP tool | Use it for |
| --- | --- |
| `get_horoscope_predictions` | Applicable Vedic birth-chart predictions |
| `get_match_report` | Kuta compatibility score and individual factors |
| `get_numerology_prediction` | Chaldean numerology for one name |
| `get_current_transits` | Current transits relative to a birth chart |
| `get_dasa_at_time` | Active Dasa periods at a chosen date and time |
| `get_dasa_for_life` | The full period schedule defined by a Dasa system |
| `predict_birth_time_range_ncc` | The highest-ranked estimated birth-time window |
| `get_horary_prediction` | Ashtamangala horary for a specific question |

`numerology_prediction` is an alias for `get_numerology_prediction`. Call one of them for each name.

For programmatic clients, connect using Streamable HTTP or stdio and call `tools/list` for the current input schemas before calling `tools/call`. Start with `get_numerology_prediction` and `{"name":"Example Studio"}`. Birth-chart tools use decimal latitude and longitude, the UTC offset at birth, day-first dates (`DD/MM/YYYY`), and 24-hour times (`HH:MM`). Ask for missing birth details. Horary requires a three-digit number from 100 to 999 chosen by the person asking the question.

## Troubleshooting

- **Rate limit reached.** The hosted route returns HTTP 429 and a `Retry-After` header when the rolling allowance is used. Tool discovery is free. Clients that share an outbound IP can share the hosted allowance. Local calls are subject to the upstream REST quota.
- **The client asks for an API key.** The public URL works with no authentication. Use the protected URL for a subscriber connection.
- **The local server won’t start.** Run `npm ci` and `npm run build` from the checkout. Confirm the client can find `node` and that the configured script path is absolute.

[MCP setup guide](https://vedastro.org/MCPServerApp.html) · [REST API and subscription](https://vedastro.org/API.html) · [VedAstro Python SDK](https://github.com/VedAstro/VedAstro.Python) · [MIT license](LICENSE)
