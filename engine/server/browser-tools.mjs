// The browser tools every teammate can use. One list, shared by the engine (API brains) and by the MCP bridge
// (Claude Code and Codex), so every brain sees the same tools. No dependencies: the bridge loads this file too.
export const BROWSER_SERVER = 'td_browser';

const WATCH = 'Your own private browser; the CEO can watch it in the game.';

export const BROWSER_TOOLS = [
  { name: 'browser_open', description: `Open a web page. ${WATCH} Each site needs a sign-off: if you do not have one, the CEO is asked. You never sign in or type passwords. If a page needs a login, open it with signed_in true: if the CEO has not signed in there for you, a card in the chat lets them sign in and approve (net.session), and anything that posts, sends, buys or deletes needs another (net.act). Returns the page text and the numbered links, buttons and fields.`,
    properties: { url: { type: 'string', description: 'Address, e.g. https://example.com/pricing' }, signed_in: { type: 'boolean', description: "Use the CEO's saved sign-ins for this site" } }, required: ['url'] },
  { name: 'browser_read', description: 'Read the current page again (text plus numbered links, buttons and fields), optionally scrolling first.',
    properties: { scroll: { type: 'string', enum: ['down', 'up', 'top'], description: 'Scroll before reading' } }, required: [] },
  { name: 'browser_click', description: 'Click a numbered link or button from the last page reading. Returns the page afterwards.',
    properties: { id: { type: 'integer', description: 'The number in square brackets' } }, required: ['id'] },
  { name: 'browser_type', description: 'Type text into a numbered field from the last page reading, optionally pressing Enter. Never for passwords or payment details.',
    properties: { id: { type: 'integer' }, text: { type: 'string' }, submit: { type: 'boolean', description: 'Press Enter afterwards' } }, required: ['id', 'text'] },
  { name: 'browser_back', description: 'Go back one page.', properties: {}, required: [] },
  { name: 'browser_close', description: 'Close your browser when you are done with it, so it does not stay open for nothing. Open a page again later if you need one. If the CEO is using the window right now, it stays open.', properties: {}, required: [] },
  { name: 'browser_screenshot', description: 'Take a screenshot of the current browser page. Returns the image and automatically posts it to the chat so you and the CEO can inspect it. Always give a short caption: what it shows and what to look at.',
    properties: { post: { type: 'boolean', description: 'Whether to post the screenshot to the chat (default true)' }, caption: { type: 'string', description: 'Optional short caption explaining what this screenshot shows' } }, required: [] },
];

// Asking the CEO for a secret: not a browser tool, but it travels over the same bridge.
export const SECRET_TOOL = { name: 'secret_ask', description: 'Ask the CEO for a secret you need (an API key, an OAuth token, a code or link they must copy for you). A private box appears in the chat for them to paste it into; you never see the value. Then use it by name: %NAME% in the command tool, $NAME in your own shell. Only ask when you really need it.',
  properties: { name: { type: 'string', description: 'Name in capitals, e.g. YT_CLIENT_SECRET' }, why: { type: 'string', description: 'What you need it for, one short sentence' } }, required: ['name'] };
// Looking back at older chats (memory.mjs): also not a browser tool, and it travels over the same bridge.
export const RECALL_TOOL = { name: 'recall', description: 'Look back at your older chats with the CEO and project rooms you spoke in. Give a query to search them (you get the best matches with a summary and a matching line), or a chat id to read that chat. With neither, you get your latest chats.',
  properties: { query: { type: 'string', description: 'Words to search for, e.g. "pricing page launch date"' }, chat: { type: 'string', description: 'A chat id from an earlier answer or from your memory, to read that chat' } }, required: [] };
// Deep research on the open web (Tavily, research.mjs): the team's own key, kept on the server.
export const RESEARCH_TOOL = { name: 'web_research', description: 'Research the open web with Tavily and get cited sources. depth "quick" (default, a few seconds): a web search with the best passages. depth "deep" (up to two minutes, use it sparingly, a few per hour): a full cited report on a question, for market, competitor, customer or technical research. Or give urls to read those pages. Always say which sources you used.',
  properties: { query: { type: 'string', description: 'The question or topic, in full words, e.g. "How do tea subscription brands reduce churn?"' }, depth: { type: 'string', enum: ['quick', 'deep'], description: 'quick = search (default), deep = cited report' }, urls: { type: 'array', items: { type: 'string' }, description: 'Optional: up to 5 pages to read in full instead of searching' } }, required: [] };
export const BRIDGE_TOOLS = [...BROWSER_TOOLS, SECRET_TOOL, RECALL_TOOL, RESEARCH_TOOL];
export const isBrowserTool = (name) => BROWSER_TOOLS.some((t) => t.name === name);
