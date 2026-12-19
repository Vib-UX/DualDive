## Quest form (project pitch / demo / hosted / roadmap)

### 1. Project pitch *(Type: content)*

DualDive is a peer-to-peer battle arena that runs *inside* the agent wait: two developers on Cursor, Claude, or another coding agent stake the prompt cost in CKB over **Nervos Fiber**, play Chess or Flappy while both agents keep building, and settle the pot on-channel when the wait ends. It is for agentic-IDE builders who already burn idle minutes between prompts. They use it so that wait funds the next prompt with skill instead of leaking into short-form scroll, and so micropayment settlement does not wait on an L1 block. Full product walkthrough: https://youtu.be/5IpMY-uSsAc

**Links**
- Demo video: https://youtu.be/5IpMY-uSsAc
- https://github.com/Vib-UX/DualDive
- https://open-vsx.org/extension/dualdive/dualdive-ide

---

### 2. Demo video *(Type: content)*

**Video (primary):** https://youtu.be/5IpMY-uSsAc  
Landing also embeds a local reel: https://github.com/Vib-UX/DualDive/tree/main/landing

**Journey shown (in https://youtu.be/5IpMY-uSsAc)**
- Two peers wait on agents, open the DualDive battle surface, and enter a Chess or Flappy match
- Each side uses a browser **WASM Fiber** node dual-funded to the DualDive relay `fnn`
- Prompt-cost stakes move as Fiber channel payments (invoices / keysend-style settlement on-channel)
- Winner sees reward / stake labels in the activity feed when the match ends

**Mocked / call-outs in the reel**
- Tunnel endpoints (ngrok / Cloudflare) are session-specific and may not be live in the video
- Mainnet liquidity and production hosted relay are not claimed; demo is CKB **testnet** Fiber
- Claude / Codex install surfaces are marked coming soon on the landing; Cursor path is the shipped Open VSX extension

---

### 3. Hosted demo (or interface) and testing instructions *(Type: content)*

**Watch first**
- Product demo video: https://youtu.be/5IpMY-uSsAc (Fiber path and UI match what judges should expect)

**Product interface (shipped)**
- Open VSX extension: https://open-vsx.org/extension/dualdive/dualdive-ide (publisher `dualdive`, **dualdive-ide 0.1.8**)
- Landing: clone the repo and open `landing/index.html`, or browse https://github.com/Vib-UX/DualDive/tree/main/landing
- Repo + architecture: https://github.com/Vib-UX/DualDive

**How Fiber shows up (same path as the video)**
- Each player runs an in-browser `fiber-js` / WASM node and opens a dual-funded channel to the DualDive relay `fnn`
- Match stakes settle as channel payments when the game ends (no L1 send per move)
- On-chain channel proofs (testnet): https://github.com/Vib-UX/DualDive/blob/main/README.md#live-fiber-test-transactions  
  Example channel open: https://testnet.explorer.nervos.org/transaction/0x2cdafcdd6ffa88afeeeb0ddde74bc47f9dec1e1503ffa5465edb74386ba15a44

**Judge test path (local)**
1. Watch https://youtu.be/5IpMY-uSsAc for the complete Fiber user journey
2. Install **dualdive-ide 0.1.8** from Open VSX in Cursor / VS Code
3. Clone https://github.com/Vib-UX/DualDive and run the battle terminal: `cd demo/fiber-wallet && npm install && npm run dev` (Vite on `:4180`)
4. Run relay + `fnn` per README (CKB testnet RPC `https://testnet.ckbapp.dev/`); open dual-funded channels; join Chess or Flappy; stake and settle on-channel
5. If remote: point `/fiber-rpc` and matchmaking WebSocket at the host tunnels described in README Technical architecture (tunnels are ephemeral; expect to re-provision)

**Honest limits**
- No always-on public hosted matchmaking URL in-repo; demo is extension + local/remote relay you control
- Testnet CKB / Fiber liquidity required for real channel opens

---

### 4. What works now and what comes next *(Type: content)*

**Works today**
- Dual-funded Nervos Fiber channels (browser WASM ↔ relay `fnn`) on CKB testnet
- Matchmaking lobby; Chess and Flappy; prompt-cost stake invoices; on-channel pot / refund settlement
- **dualdive-ide 0.1.8** on Open VSX (Cursor / VS Code path)
- Landing page with Fiber topo story (PEER A / WASMFiber / DualDive / PEER B)
- Product demo video: https://youtu.be/5IpMY-uSsAc
- Explorer-backed channel open / close / top-up txs documented in README

**Mocked or incomplete**
- Claude plugin path and Codex surface: landing marks **Coming soon** (not a finished install flow)
- Production always-on hosted relay / mainnet liquidity: not shipped
- Tunnel URLs in architecture notes are session demos, not permanent infra
- Stronger wallet / channel UX and force-close hardening still needed before real mainnet funds

**Next**
- Polish Claude install; ship Codex surface
- Production relay hosting + clearer channel onboarding
- Mainnet liquidity and expert review before real stakes
- More demos beyond https://youtu.be/5IpMY-uSsAc; validate rematch / habit signals from dogfooding

**Since Quest 2**
- Landing Fiber visualization rewritten as human→agent→WASMFiber→DualDive story with browser chrome and bidir channel rails
- Hackathon draft answers tightened with market research + Open VSX proof links
- README Technical architecture + live Fiber explorer table for judge verification
- Published walkthrough video for judges: https://youtu.be/5IpMY-uSsAc

---

# DualDive: Hackathon Application Draft

**Status:** Draft only, not submitted.  
**Repo:** https://github.com/Vib-UX/DualDive  
**Extension:** https://open-vsx.org/extension/dualdive/dualdive-ide

Use the section headers below to copy-paste into the form.

---

## Part A: Form answers (sections 3–15)

### 3. Project overview *(Type: social)*

**Tagline:** Build with agents. Battle on Fiber.

- P2P battle arena *inside* the agent wait (Cursor / Claude / other agents)
- Match over **Nervos Fiber**; stake prompt cost in CKB; play **Chess** or **Flappy**
- Winner takes the pot on-channel (no L1 wait for settlement)
- For agentic-IDE builders who want idle minutes to mean something

**Links**
- https://github.com/Vib-UX/DualDive
- https://open-vsx.org/extension/dualdive/dualdive-ide
- Fiber channels (similar problem space): https://www.fiber.world/docs/how-it-works
- Agentic coding scale: https://menlovc.com/perspective/2026-the-state-of-enterprise-ai/

---

### 4. Problem or pain point *(Type: content)*

- Agentic prompts create **3–4+ min** idle waits, often many times a day
- Leaving the task costs focus: interruption recovery is slow; short-form scroll is the default fill
- Games live outside the IDE; L1 crypto settles too slowly for a match pot
- DualDive targets that overlap: **same wait, same stake, same session**

**References**
- Interruption cost: https://blog.ninlabs.com/blog/programmer-interrupted/
- Short-form video vs break quality (CHI 2023): https://dl.acm.org/doi/10.1145/3544548.3580778
- Daily AI coding use: https://survey.stackoverflow.co/2026/ai/data
- Agentic IDE feature adoption: https://blog.github.com/news-insights/octoverse/octoverse-commits-pushes-reach-new-highs-in-2026-as-developers-build-with-agents/

---

### 5. Value proposition *(Type: content)*

- Turn agent wait into a fair micro-stakes match
- Stake ≈ prompt cost; play while both agents keep building
- Settle the pot over Fiber the moment the game ends
- Idle time funds the next prompt instead of vanishing

**References**
- Why channels beat L1 for micropayments: https://www.fiber.world/docs
- Open channel + pay (Fiber): https://www.fiber.world/docs/build/open-channel-payment
- AI coding as enterprise killer use case: https://menlovc.com/perspective/2026-the-state-of-enterprise-ai/
- Lightning-style off-chain settle (analog): https://docs.lightning.engineering/

---

### 6. Target audience *(Type: content)*

**Primary**
- Developers / creators on agentic tools (Cursor, Claude Code, VS Code + agents)
- Power users with frequent multi-minute waits
- Crypto- or Fiber/CKB-curious builders

**Secondary**
- Designers/animators on Claude waiting with a developer partner

**Not for**
- Casual mobile gamers; fully custodial fiat “click and play”; enterprise compliance-first teams today

**References**
- AI tool / assistant usage: https://survey.stackoverflow.co/2026/ai/data
- Weekly/daily AI agents at work: https://blog.jetbrains.com/research/2026/08/ai-coding-agent-adoption-2026/
- IDE distribution surface (our ship path): https://open-vsx.org/about

---

### 7. Market research and size *(Type: content)*

**Research (refreshed Dec 2026)**
- Secondary: Menlo, Grand View, SO/JetBrains/Octoverse 2026, vendor filings (full brief in Part B)
- Primary: DualDive CKB testnet Fiber opens/settlements + IDE dogfooding

**TAM (headline)**
- Enterprise AI coding ~**$34B** (2026); broader enterprise AI ~**$177B** — https://menlovc.com/perspective/2026-the-state-of-enterprise-ai/
- AI code-assistants product market ~**$8.5B (2025)** / ~**$10.3B (2026)** → **$42.8B by 2033** — https://www.grandviewresearch.com/industry-analysis/ai-code-assistants-market-report
- Alternate analyst path: **$8.14B (2025)** → **$127B by 2032** — https://www.marketsandmarkets.com/Market-Reports/ai-code-assistants-market-53503659.html

**SAM (agentic IDE users)**
- SO 2026: **83%** any AI tool; **65.9%** coding assistants/agents; **73%** of those daily — https://survey.stackoverflow.co/2026/ai/data
- JetBrains 2026: **90%** AI agents weekly / **68%** daily — https://blog.jetbrains.com/research/2026/08/ai-coding-agent-adoption-2026/
- Octoverse 2026: **55%** of Copilot MAUs use agentic features — https://blog.github.com/news-insights/octoverse/octoverse-commits-pushes-reach-new-highs-in-2026-as-developers-build-with-agents/
- Vendor scale: Copilot **50M** users — https://www.microsoft.com/en-us/investor/events/fy-2026/earnings-fy-2026-q4 ; Claude Code **>$2.5B** run-rate — https://www.anthropic.com/news/anthropic-raises-30-billion-series-g-funding-380-billion-post-money-valuation ; Cursor Series D — https://cursor.com/blog/series-d

**Why wait leaks to short-form (DualDive context)**
- Interruption recovery **10–15 min** — https://blog.ninlabs.com/blog/programmer-interrupted/
- Short-form video hurts break quality vs rest — https://dl.acm.org/doi/10.1145/3544548.3580778

**SOM (12–24 months)**
- Crypto-/Fiber-curious builders via IDE install → **thousands → low tens of thousands**
- Gated by Fiber liquidity + wallet UX; GTM via Open VSX / Claude plugins / Nervos
  - Shipped: https://open-vsx.org/extension/dualdive/dualdive-ide · https://github.com/Vib-UX/DualDive

**Proof**
- Live Fiber txs: https://github.com/Vib-UX/DualDive/blob/main/README.md#live-fiber-test-transactions
- Channel open: https://testnet.explorer.nervos.org/transaction/0x2cdafcdd6ffa88afeeeb0ddde74bc47f9dec1e1503ffa5465edb74386ba15a44

*(Full cited brief: Part B below.)*

---

### 8. Competition and differentiation *(Type: content)*

**Alternatives today**
- Doomscrolling / short-form social
- Discord play; separate blockchain games; tip bots
- IDE collab without Fiber stakes (e.g. Live Share)

**Why now**
- Agentic coding made synchronized multi-minute waits common
- Fiber brings Lightning-style channels to CKB so stakes settle off the L1 hot path

**Hard to copy**
- Dual IDE surfaces (Cursor extension + Claude mod) + dual-funded Fiber to a relay hub
- Game authority settles pot by TLC/keysend (not a web-game skin)
- Moat: channel liquidity, relay ops, IDE distribution — not chess rules

**References**
- IDE collab analog: https://visualstudio.microsoft.com/services/live-share/
- Fiber vs L1 micropayments: https://www.fiber.world/docs/how-it-works
- FNN / Fiber protocol: https://github.com/nervosnetwork/fiber
- Lightning off-chain settle (analog): https://docs.lightning.engineering/
- Agentic wait ubiquity: https://blog.github.com/news-insights/octoverse/octoverse-commits-pushes-reach-new-highs-in-2026-as-developers-build-with-agents/

---

### 9. Product-market fit *(Type: content)*

**Signals we expect**
- Rematches in the same work session
- Stake sized to real prompt cost
- Extension stays installed for battle feed/ledger, not only the game

**Beyond incentives**
- Habit: DualDive opens on long agent runs without airdrop prompts
- Proxies: Open VSX installs, completed Fiber settlements, rematch rate, channel uptime

**References**
- Daily coding-assistant habit base: https://survey.stackoverflow.co/2026/ai/data
- Weekly/daily agent use at work: https://blog.jetbrains.com/research/2026/08/ai-coding-agent-adoption-2026/
- Distribution already live: https://open-vsx.org/extension/dualdive/dualdive-ide
- Settlement proofs: https://github.com/Vib-UX/DualDive/blob/main/README.md#live-fiber-test-transactions

---

### 10. Validation and traction *(Type: content)*

- Dual-funded Fiber channels on CKB testnet (opens, closes, top-ups)
- On-channel settlement verified (winner 2× stake) + activity-feed labels
- Shipped **dualdive-ide 0.1.8** on Open VSX (publisher `dualdive`)
- fiber-wallet battle terminal + landing with live demo reel

**Open VSX (distribution proof)**
- Extension page: https://open-vsx.org/extension/dualdive/dualdive-ide
- Publisher namespace: https://open-vsx.org/namespace/dualdive
- Registry API (v0.1.8): https://open-vsx.org/api/dualdive/dualdive-ide
- VSIX download: https://open-vsx.org/api/dualdive/dualdive-ide/0.1.8/file/dualdive.dualdive-ide-0.1.8.vsix

**On-chain / repo proofs**
- Live Fiber txs: https://github.com/Vib-UX/DualDive/blob/main/README.md#live-fiber-test-transactions
- Channel open example: https://testnet.explorer.nervos.org/transaction/0x2cdafcdd6ffa88afeeeb0ddde74bc47f9dec1e1503ffa5465edb74386ba15a44
- Explorer: https://testnet.explorer.nervos.org/

---

### 11. User experience, onboarding and go-to-market *(Type: content)*

**Discover**
- Landing · Open VSX · hackathon demos

**Onboard**
- Install `dualdive-ide` → fund Fiber channel (MetaMask OmniLock / WASM) → connect relay
- Prompt opens lobby → Chess/Flappy → stake ≈ prompt cost → settle in sidebar
- Claude path: plugin + `/dualdive`

**Easy**
- Stay in the IDE; no L1 wait for payout

**GTM**
- Open VSX + Claude plugin dir + Nervos/Fiber community
- Short landing demo; builder threads with explorer links

**References**
- Extension: https://open-vsx.org/extension/dualdive/dualdive-ide
- Open VSX as IDE marketplace: https://open-vsx.org/about
- Fiber node / channel UX pattern: https://www.fiber.world/docs/quick-start/run-a-node
- Repo + architecture: https://github.com/Vib-UX/DualDive

---

### 12. Revenue model and sustainability *(Type: content)*

**Near-term**
- Hackathon / open-source; no take-rate required

**Path to revenue**
- Small **relay fee** on settled pots
- Optional **hosted relay** for teams; premium matchmaking

**Assumptions**
- Margins from liquidity ops, not token emissions
- Value = cover prompt cost with skill during time already spent waiting

**References**
- Fiber routing / hop fees (network precedent): https://www.fiber.world/docs
- Public relay / liquidity ops: https://github.com/nervosnetwork/fiber/blob/develop/docs/public-nodes.md
- Lightning fee / routing analog: https://docs.lightning.engineering/
- Our shipped surface (distribution before monetization): https://open-vsx.org/extension/dualdive/dualdive-ide

---

### 13. Fiber use and system design *(Type: technical)*

**Why Fiber**
- Lightning-style payment channels on CKB
- Each player’s WASM/`fiber-js` node dual-funds a channel to a relay `fnn`
- Match stakes move as settled TLC payments on those channels

**Main user flow**
- IDE wait → ensure channel → relay invoices stake → both pay
- Chess / Flappy → relay pays winner (or refunds draw) on-channel
- Matchmaking over WebSocket; pot does not wait for L1 per move

**Proof**
- https://github.com/Vib-UX/DualDive
- Channel open: https://testnet.explorer.nervos.org/transaction/0x2cdafcdd6ffa88afeeeb0ddde74bc47f9dec1e1503ffa5465edb74386ba15a44
- Live Fiber txs: https://github.com/Vib-UX/DualDive/blob/main/README.md#live-fiber-test-transactions

**References**
- How Fiber channels work: https://www.fiber.world/docs/how-it-works
- Open channel + payment: https://www.fiber.world/docs/build/open-channel-payment
- FNN reference impl: https://github.com/nervosnetwork/fiber

---

### 14. Technical implementation and roadmap *(Type: technical)*

**Stack**
- TypeScript monorepo: `relay/` (matchmaking + Fiber RPC), `packages/cursor-extension`, `packages/claude-mod`, `demo/fiber-wallet` (Vite + WASM)
- CKB testnet RPC `testnet.ckbapp.dev`; fnn 0.10.x / fiber-js

**Works today**
- Dual-funded channels, stake invoices, Chess/Flappy, on-channel settlement
- Open VSX **0.1.8**; landing + demo video

**Incomplete / next**
- Claude install polish; Codex surface; production relay; stronger channel UX; mainnet liquidity

**Links / references**
- https://github.com/Vib-UX/DualDive
- https://open-vsx.org/extension/dualdive/dualdive-ide
- https://open-vsx.org/api/dualdive/dualdive-ide
- Fiber node software: https://github.com/nervosnetwork/fiber
- Fiber docs: https://www.fiber.world/docs

---

### 15. Security, regulation and key risks *(Type: content)*

**Security**
- Relay holds liquidity + settlement authority; downtime/compromise can lock or delay stakes
- Invoice/preimage + force-close paths need hardening; browser WASM keys are device-local risk

**Regulation**
- Staked games can look like gambling by jurisdiction
- Frame stakes as “cover prompt cost,” disclose risk, geoblock if required — not legal advice

**Other risks**
- Testnet ≠ mainnet liquidity; IDE store policies; shallow copycats
- Expert review before mainnet funds or any fiat on-ramp

**References**
- Fiber channel open/close + dispute on L1: https://www.fiber.world/docs/how-it-works
- Watchtower / offline safety (Fiber): https://www.fiber.world/docs
- FNN WIP / use-with-caution: https://github.com/nervosnetwork/fiber
- Lightning operational security analog: https://docs.lightning.engineering/

---

## Part B: Market research brief (full citations)

*Refreshed Dec 19, 2026 for a 2027-bound hackathon. Prefer sources after July 2025. Gaps called out explicitly. Draft only.*

### Research conducted

- Secondary research from late-2025 and 2026 vendor disclosures, VC market reports, and developer surveys (cited below)
- Primary product validation: DualDive CKB testnet Fiber channel opens/settlements and IDE extension dogfooding (separate from this market section)
- Context-switching / attention studies remain classic HCI literature (mostly pre-2025); they are kept because the mechanism has not been superseded by a newer consensus study

**Freshness note**
- Prefer **Menlo Ventures Nov 2026**, **Microsoft FY26 (Jul 2026)**, **Anthropic Series G (Feb 2026)**, **Stack Overflow 2026**, **JetBrains 2026**, **GitHub Octoverse 2026**, **Grand View June 2026**, **MarketsandMarkets Dec 2026**
- Where a later company figure is missing, the last official number is labeled and not stretched

---

### 1. AI coding assistants: market size (TAM) and growth

| Claim | Number | As-of | Source |
|---|---|---|---|
| Enterprise **AI coding** spend (Menlo bottom-up) | **$34.0B** (up ~7.7x YoY; 2025 restated ~$4.4B) | Sep 2026 | [Menlo Ventures 2026 State of Enterprise AI](https://menlovc.com/perspective/2026-the-state-of-enterprise-ai/) |
| Claude Code + Codex share of coding spend (Menlo estimate) | **$24.0B** combined (**~70%** of coding) | 2026 | same Menlo 2026 report |
| Total enterprise AI **deployment** spend | **~$177B** (up ~5.4x from ~$33B prior year) | Sep 2026 | same |
| Prior-year enterprise coding baseline | **$4.0B** coding (55% of $7.3B departmental AI) | 2025 | [Menlo 2025 State of Generative AI](https://menlovc.com/perspective/2025-the-state-of-generative-ai-in-the-enterprise/) |
| Global **AI code assistants** market (analyst scope) | **$8.5B (2025)**; **$10.3B (2026 est.)**; **$42.8B by 2033**; **22.5% CAGR** | Updated June 2026 | [Grand View Research](https://www.grandviewresearch.com/industry-analysis/ai-code-assistants-market-report) |
| Alternate analyst forecast | **$8.14B (2025)** → **$127.05B by 2032**; **48.1% CAGR** | Published Dec 2026 | [MarketsandMarkets](https://www.marketsandmarkets.com/Market-Reports/ai-code-assistants-market-53503659.html) |
| Coding AI agents & copilots product revenue (narrow) | **~$4B**; top 3 hold **~70%+** | Dec 2025 | [CB Insights](https://www.cbinsights.com/research/report/coding-ai-market-share-december-2025/) |
| Long-run economic TAM framing | ≈**48M** pros × ~**$2,000**/yr ≈ **~$100B**/yr | Jan 2026 | [William Blair PDF](https://www.williamblair.com/-/media/downloads/eqr/2026/williamblair_cracking-the-code-how-ai-is-transforming-software-development.pdf) |

**Scope caveat:** Menlo **$34B coding** is enterprise deployment spend (bottom-up). Grand View / MarketsandMarkets use different "AI code assistants" definitions. Do not treat them as the same TAM; cite the methodology that matches the claim.

**Vendor scale (ARR / users), freshest company or press figures**

- **GitHub Copilot**
  - **50 million** users (company, Jul 29, 2026 FY26 Q4 earnings). Source: [Microsoft FY26 Q4 transcript](https://www.microsoft.com/en-us/investor/events/fy-2026/earnings-fy-2026-q4)
  - Copilot revenue accelerated **>60% QoQ** after June 2026 usage-based billing. Same call.
  - Earlier 2026 checkpoints: **>4.7M paid** subscribers (Jan 28, 2026 FY26 Q2); **~140,000** organizations using Copilot (Apr 29, 2026 FY26 Q3). Sources: [FY26 Q2](https://www.microsoft.com/en-us/investor/events/fy-2026/earnings-fy-2026-q2), [FY26 Q3](https://www.microsoft.com/en-us/investor/events/fy-2026/earnings-fy-2026-q3)
  - Mid-2025 reference (superseded for user count): **20M** all-time users (Jul 2025). Source: [TechCrunch](https://techcrunch.com/2025/07/30/github-copilot-crosses-20-million-all-time-users/)
  - **Gap:** Microsoft still does not publish a clean Copilot MAU vs all-time-users breakdown on every call.

- **Claude Code (Anthropic)**
  - Last **company-stated** run-rate: **>$2.5B**; more than doubled since start of 2026; weekly active users **doubled** since Jan 1, 2026; business subscriptions **4x**; enterprise **>50%** of Claude Code revenue (Feb 12, 2026 Series G). Source: [Anthropic Series G announcement](https://www.anthropic.com/news/anthropic-raises-30-billion-series-g-funding-380-billion-post-money-valuation)
  - Work adoption (survey): **18%** of pros at work (Jan 2026 AI Pulse) → **~39%** (May-Jul 2026 Developer Ecosystem). Sources: [JetBrains AI Pulse Apr 2026](https://blog.jetbrains.com/research/2026/04/which-ai-coding-tools-do-developers-actually-use-at-work/), [JetBrains agent adoption Aug 2026](https://blog.jetbrains.com/research/2026/08/ai-coding-agent-adoption-2026/)
  - **Gap:** Anthropic has **not** published a newer standalone Claude Code ARR after Feb 12, 2026 (S-1 omits product split). Do not treat third-party trackers as company figures.

- **Cursor (Anysphere)**
  - Company: crossed **$1B** annualized revenue by Nov 2025 (Series D). Source: [Cursor Series D](https://cursor.com/blog/series-d)
  - Press: **~$2B** ARR by Feb 2026; **~$3B** annualized by late Apr 2026; **>3,000** customers at ≥$100k ACV. Sources: [Bloomberg](https://www.bloomberg.com/news/articles/2026-05-21/cursor-hits-3-billion-annual-sales-rate-ahead-of-spacex-deal), [TNW Apr 2026](https://thenextweb.com/news/cursor-anysphere-2-billion-funding-50-billion-valuation-ai-coding) (also cites **1M+** paying customers / **~50k** enterprise teams)
  - Sacra estimate: ~**$4B** annualized by May 2026 (analyst, not company). Source: [Sacra Cursor](https://sacra.com/c/cursor/)
  - JetBrains work adoption: **18%** (Jan 2026) → **12%** (May-Jul 2026). Source: JetBrains links above
  - **Gap:** No new company-published ARR after Series D; May 2026 $4B is third-party.

- **OpenAI Codex / ChatGPT coding**
  - Company/press: **~1.6M** weekly active Codex users (early Mar 2026); **4M** WAU by Apr 21, 2026 (OpenAI via WSJ). Sources: [Fortune](https://fortune.com/2026/03/04/openai-codex-growth-enterprise-ai-agents/), [WSJ](https://www.wsj.com/cio-journal/openai-is-working-with-consultants-to-sell-codex-f355b1b9)
  - **Gap:** OpenAI has **not** published an official Codex ARR. Third-party ARR trackers exist for mid/late 2026; treat as unverified unless OpenAI discloses.

**How this supports DualDive**

- Coding is the breakout enterprise AI category (**$34B** Menlo 2026), so agent wait inventory is large and growing
- DualDive does not need a share of that subscription spend; it sits **next to** Copilot / Claude Code / Cursor / Codex waits
- Every long agent run is a candidate session for in-IDE Fiber stakes

---

### 2. Developers actively using AI coding tools

| Claim | Number | As-of | Source |
|---|---|---|---|
| Use at least one AI tool | **83%** | 2026 survey | [Stack Overflow 2026 AI data](https://survey.stackoverflow.co/2026/ai/data) |
| AI coding assistants or coding agents | **65.9%** | 2026 | same |
| AI agents or automated workflows | **26.2%** | 2026 | same |
| Daily use among coding-assistant users | **73%** | 2026 | same |
| Daily AI users spending ≥2 hours/day with AI | **55%** (incl. **31%** at 4+ hours) | 2026 | same |
| Any AI at work (pros) | **90%** | Jan 2026 | [JetBrains AI Pulse](https://blog.jetbrains.com/research/2026/04/which-ai-coding-tools-do-developers-actually-use-at-work/) |
| AI coding agents at work ≥ weekly / daily | **90%** weekly; **68%** daily | May-Jul 2026 | [JetBrains agent adoption](https://blog.jetbrains.com/research/2026/08/ai-coding-agent-adoption-2026/) |
| Claude Code / Copilot / Cursor at work | **39%** / **21%** / **12%** | May-Jul 2026 | same JetBrains 2026 Ecosystem |
| Copilot MAUs using agentic features | **55%** (from **35%** YoY) | 2026 | [GitHub Octoverse 2026](https://blog.github.com/news-insights/octoverse/octoverse-commits-pushes-reach-new-highs-in-2026-as-developers-build-with-agents/) |
| PRs that start with an agent first draft | **>40%** by Sep 2026 (from **17%** in Mar) | 2026 | same Octoverse |
| GitHub platform users | **225M** (Nadella, Jul 2026) | Jul 2026 | [Microsoft FY26 Q4](https://www.microsoft.com/en-us/investor/events/fy-2026/earnings-fy-2026-q4) |

**Prior survey (kept for trend, not as current state)**
- Stack Overflow 2025: 84% use/plan AI; 51% of pros daily; ~31% using agents. Sources: [SO 2025 AI](https://survey.stackoverflow.co/2025/ai), [press](https://stackoverflow.co/company/press/archive/stack-overflow-2025-developer-survey/)

**How this supports DualDive**

- AI wait is **mainstream** and increasingly **agentic** (Octoverse + JetBrains 2026)
- DualDive wedge is the growing set of people already living in long agent runs across Cursor, Claude Code, Copilot Agent Mode, and Codex

---

### 3. Attainable market: IDE / extension / agentic tooling

| Claim | Number | As-of | Source |
|---|---|---|---|
| Visual Studio + VS Code monthly active developers | **50M MAU** (combined) | May 2025 | [Microsoft Developer Blog](https://developer.microsoft.com/blog/celebrating-50-million-developers-the-journey-of-visual-studio-and-visual-studio-code/) |
| VS Code Marketplace extensions | **100,000+** | May 2025 | same |
| **Gap:** newer combined VS/VS Code MAU | **Not found** as of Dec 2026 | n/a | Microsoft has not republished a later combined MAU in sources checked |
| Cursor paying customers (press) | **1M+** paying; **~50k** enterprise teams | Apr 2026 coverage | [TNW](https://thenextweb.com/news/cursor-anysphere-2-billion-funding-50-billion-valuation-ai-coding) |
| DualDive distribution already shipped | Open VSX **dualdive-ide** + Claude plugin path + fiber-wallet battle terminal | Current | [Open VSX](https://open-vsx.org/extension/dualdive/dualdive-ide) |

**TAM / SAM / SOM (assumptions stated)**

| Layer | Estimate | Assumption |
|---|---|---|
| **TAM** | Near-term: Menlo **$34B** enterprise coding (2026) as the most current spend signal; alternate analyst product markets **$8–10B (2025–26)** growing to tens of billions; long-run economic framing still ~**$100B**/yr (William Blair Jan 2026) | Prefer Menlo for enterprise coding spend now; prefer Grand View/MnM for multi-year product forecasts |
| **SAM** | Developers on agentic IDEs with multi-minute waits: **millions** (SO 2026 coding-assistant users; JetBrains 90% weekly agents; Copilot 50M users with 55% agentic) | Intersection of 2026 surveys + vendor user bases |
| **SOM (12–24 mo)** | Crypto-/Fiber-curious builders who will install an IDE extension and open a channel: **thousands → low tens of thousands** | Small % of SAM; gated by Fiber liquidity + wallet UX; GTM via Open VSX, Claude plugin, Nervos community |

**How this supports DualDive**

- Distribution is **extension-native** (same surface as Copilot/Claude)
- 50M IDE MAUs (last Microsoft figure) + huge agent adoption prove side tools can ride the wait
- DualDive only needs a thin Fiber-curious slice of agent users, not the whole TAM

---

### 4. Context switching: why the agent wait leaks to TikTok

*These studies are older than mid-2025; no widely cited 2026 replacement meta-study was found. Mechanism still applies to agent waits.*

| Claim | Number / finding | Source |
|---|---|---|
| After interruption, **10–15 min** before first code edit; only **10%** resume editing in **<1 min**; ~**30%** of sessions take **>30 min** to first edit | Classic programmer interruption study (10k sessions, 86 programmers) | [Parnin & Rugaber overview](https://blog.ninlabs.com/blog/programmer-interrupted/); [paper PDF](http://www.chrisparnin.me/pdf/parnin-sqj11.pdf); [Springer](https://link.springer.com/article/10.1007/s11219-010-9104-9) |
| Devs switch tasks ~**13×/hour**, ~**6 min** per task | Observational productivity research | [Meyer et al. chapter / Springer](https://link.springer.com/chapter/10.1007/978-1-4842-4221-6_12) |
| Regaining flow after a switch often takes **5–20 minutes** (self-report) | Developer survey on task switching | [arXiv PDF](https://arxiv.org/pdf/1805.05504) |
| **Attention residue**: unfinished / interrupted work leaves thoughts that hurt the next task | Lab experiments | [Leroy 2009, DOI](https://doi.org/10.1016/j.obhdp.2009.04.002); [ScienceDirect](https://www.sciencedirect.com/science/article/abs/pii/S0749597809000399) |
| **TikTok / short-form video** during a break **degrades prospective memory** (intention recall) vs YouTube, Twitter, or rest | CHI 2023, N=60 | [ACM CHI 2023](https://dl.acm.org/doi/full/10.1145/3544548.3580778) |
| Brief short-form video exposure can impair **proactive task-switching preparation** ("swiping disrupts switching") | 2025 behavioral study, N=72 | [MDPI Behavioral Sciences](https://www.mdpi.com/2076-328X/15/8/1070) |
| Blocking online distractions raised self-reported productivity for information workers | Field study, n≈32 | [Mark et al. / ResearchGate](https://www.researchgate.net/publication/319605206_How_blocking_distractions_affects_workplace_focus_and_productivity) |

**How this supports DualDive**

- Agent runs create a **structured interruption** (wait for the model)
- High-cost failure mode: leaving the IDE for short-form social (TikTok)
- Research shows that uniquely damages intention recall and re-entry to work
- DualDive keeps the body in the IDE and turns wait into a **bounded, same-context activity** instead of an open-ended feed

---

### 5. Positioning synthesis (for DualDive market case)

**Problem**

- Agentic coding made synchronized multi-minute waits ubiquitous (SO 2026, JetBrains 2026, Octoverse 2026)
- Filling that wait with TikTok/YouTube incurs a documented cognitive tax (CHI short-form video; Parnin edit lag; Leroy attention residue)

**Insight**

- Competitor during the agent phase is not another AI coder
- It is **attention escape** to social media

**Offer**

- Social, Fiber-settled battle terminal inside Cursor/Claude/VS Code
- Stake the prompt cost
- Play Chess/Flappy while both agents run
- Settle on-channel when the game ends
- Entertainment stays in-flow; the pot can cover the next prompt

**Market fit logic**

- **TAM:** Menlo **$34B** 2026 coding spend (plus analyst product forecasts) shows money already clusters on AI coding
- **SAM:** millions of daily/weekly agent-IDE users sitting through waits
- **SOM:** installable subset via Open VSX + Claude plugins + Fiber-curious builders: small, high intent, aligned with Nervos Fiber settlement

**Proof links (product, not market)**

- Live Fiber txs: [README Live Fiber section](https://github.com/Vib-UX/DualDive/blob/main/README.md#live-fiber-test-transactions)
- Example channel open: https://testnet.explorer.nervos.org/transaction/0x2cdafcdd6ffa88afeeeb0ddde74bc47f9dec1e1503ffa5465edb74386ba15a44

---

### Short form paragraph (word-limited field)

> By late 2026, AI coding is a large, agent-heavy market: Menlo Ventures sizes enterprise coding spend at **~$34B** (within **~$177B** enterprise AI deployment spend). Analyst product forecasts still put "AI code assistants" near **$8–10B** in 2025–26 with multi-year growth (Grand View; MarketsandMarkets). GitHub Copilot has **50M** users (Microsoft FY26 Q4); Claude Code last company-stated run-rate is **>$2.5B** (Anthropic Series G, Feb 2026); Cursor press puts ARR in the **$2–3B+** range in early/mid 2026; OpenAI Codex reached **4M** weekly users by Apr 2026 (no official Codex ARR). Stack Overflow 2026 finds **83%** of developers using AI and **65.9%** using coding assistants; JetBrains finds **90%** weekly agent use among pros; Octoverse 2026 finds **55%** of Copilot MAUs on agentic features and **>40%** of PRs starting from an agent draft. DualDive SOM is the Fiber-curious slice of those agent-IDE users who will stake prompt cost in-channel instead of doomscrolling, turning dead wait into settled play without leaving the IDE.

---

### Explicit data gaps (do not invent)

- No Anthropic-published Claude Code ARR after **Feb 12, 2026**
- No OpenAI-published Codex ARR (WAU only through Apr 2026 press)
- No Microsoft republish of combined Visual Studio + VS Code **50M MAU** after May 2025
- No William Blair replacement for the ~**$100B** long-run TAM framing after Jan 2026
- Context-switch / TikTok HCI citations remain pre-2026; no 2026 meta-study found that overturns them

---

### Citation index (working URLs, refreshed)

1. https://menlovc.com/perspective/2026-the-state-of-enterprise-ai/
2. https://menlovc.com/perspective/2025-the-state-of-generative-ai-in-the-enterprise/
3. https://www.grandviewresearch.com/industry-analysis/ai-code-assistants-market-report
4. https://www.marketsandmarkets.com/Market-Reports/ai-code-assistants-market-53503659.html
5. https://www.cbinsights.com/research/report/coding-ai-market-share-december-2025/
6. https://www.williamblair.com/-/media/downloads/eqr/2026/williamblair_cracking-the-code-how-ai-is-transforming-software-development.pdf
7. https://www.microsoft.com/en-us/investor/events/fy-2026/earnings-fy-2026-q4
8. https://www.microsoft.com/en-us/investor/events/fy-2026/earnings-fy-2026-q2
9. https://www.microsoft.com/en-us/investor/events/fy-2026/earnings-fy-2026-q3
10. https://techcrunch.com/2025/07/30/github-copilot-crosses-20-million-all-time-users/
11. https://www.anthropic.com/news/anthropic-raises-30-billion-series-g-funding-380-billion-post-money-valuation
12. https://blog.jetbrains.com/research/2026/04/which-ai-coding-tools-do-developers-actually-use-at-work/
13. https://blog.jetbrains.com/research/2026/08/ai-coding-agent-adoption-2026/
14. https://cursor.com/blog/series-d
15. https://www.bloomberg.com/news/articles/2026-05-21/cursor-hits-3-billion-annual-sales-rate-ahead-of-spacex-deal
16. https://thenextweb.com/news/cursor-anysphere-2-billion-funding-50-billion-valuation-ai-coding
17. https://sacra.com/c/cursor/
18. https://fortune.com/2026/03/04/openai-codex-growth-enterprise-ai-agents/
19. https://www.wsj.com/cio-journal/openai-is-working-with-consultants-to-sell-codex-f355b1b9
20. https://survey.stackoverflow.co/2026/ai/data
21. https://survey.stackoverflow.co/2025/ai
22. https://stackoverflow.co/company/press/archive/stack-overflow-2025-developer-survey/
23. https://blog.github.com/news-insights/octoverse/octoverse-commits-pushes-reach-new-highs-in-2026-as-developers-build-with-agents/
24. https://developer.microsoft.com/blog/celebrating-50-million-developers-the-journey-of-visual-studio-and-visual-studio-code/
25. https://open-vsx.org/extension/dualdive/dualdive-ide
26. https://blog.ninlabs.com/blog/programmer-interrupted/
27. http://www.chrisparnin.me/pdf/parnin-sqj11.pdf
28. https://link.springer.com/article/10.1007/s11219-010-9104-9
29. https://link.springer.com/chapter/10.1007/978-1-4842-4221-6_12
30. https://arxiv.org/pdf/1805.05504
31. https://doi.org/10.1016/j.obhdp.2009.04.002
32. https://www.sciencedirect.com/science/article/abs/pii/S0749597809000399
33. https://dl.acm.org/doi/full/10.1145/3544548.3580778
34. https://www.mdpi.com/2076-328X/15/8/1070
35. https://www.researchgate.net/publication/319605206_How_blocking_distractions_affects_workplace_focus_and_productivity
36. https://github.com/Vib-UX/DualDive
37. https://github.com/Vib-UX/DualDive/blob/main/README.md#live-fiber-test-transactions
38. https://testnet.explorer.nervos.org/transaction/0x2cdafcdd6ffa88afeeeb0ddde74bc47f9dec1e1503ffa5465edb74386ba15a44
