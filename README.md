# SeatCheck
No AI inside: no AI keys anywhere.

## Run on your laptop (Node 20+)
    npm install
    ADMIN_KEY=change-this-long-secret npm start     # Mac/Linux
    $env:ADMIN_KEY="change-this-long-secret"; npm start   # Windows PowerShell
Open http://localhost:3000/admin/change-this-long-secret

## Put it live
1. Push this folder to GitHub.
2. Create a database at turso.tech. Copy its URL and token.
3. On render.com create a Web Service from the repo. Build: `npm install`. Start: `npm start`.
4. Add env vars: ADMIN_KEY (long random text), DATABASE_URL, DATABASE_AUTH_TOKEN.
Without Turso, data is lost when the server restarts.

## Connect to Claude
Settings > Connectors > Add custom connector. URL: https://YOUR-APP.onrender.com/mcp/YOUR_ADMIN_KEY

Then ask: "Create a SeatCheck review. Design tool, 10 seats, ₹12,000 per seat per year,
renews 2027-01-31. Users: Asha, Ravi, Meena, John, Sara, Imran, Divya."

## What to send Volopay
- App: https://YOUR-APP.onrender.com/admin/YOUR_ADMIN_KEY
- MCP link: https://YOUR-APP.onrender.com/mcp/YOUR_ADMIN_KEY
Use a key made only for this demo, and sample names only.
