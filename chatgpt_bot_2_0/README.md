# Infinity Swarm Desk

A static event-market dashboard with public Polymarket and Kalshi market data and a local paper-trading simulator.

## Run

No build system or package install is required. Serve the `chatgpt_bot_2_0` directory:

```bash
cd chatgpt_bot_2_0
python3 -m http.server 8080
```

Open `http://localhost:8080`. The app requests public market data directly from Polymarket's Gamma API and Kalshi's public market API. The browser needs network access and the APIs must permit cross-origin requests; feed failures are displayed in the dashboard.

## Paper trading

- The simulated account starts with $10,000 and is stored in this browser's local storage.
- Select a paper stake and simulate buying YES or NO at the displayed ask.
- Open positions are marked using the displayed bid; closing a position realizes the simulated P&L.
- Reset clears the local paper wallet and its trade history after a confirmation prompt.
- Prices and market availability can change between refreshes; this prototype does not model queue priority, fees, slippage, or settlement.

This is not a live trading client. It has no exchange credentials, wallet connection, or real-money order submission. The displayed data and simulated results are not investment advice or evidence that any strategy is profitable.
