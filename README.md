<div align="center">

<img src="docs/img/hero.png" alt="Botters: a real-time particle strategy game played with your AI agent" width="100%">

# Botters

**You set the doctrine. Your AI agent writes the rules your armies follow.**

A 1v1 real-time space strategy game in your browser, played with Claude Code, Codex, ChatGPT or any MCP client at your side.

[![Version](https://img.shields.io/badge/version-0.1.0-ff2e88?style=flat-square)](package.json)
[![Node](https://img.shields.io/badge/node-22%2B-5b8cff?style=flat-square)](https://nodejs.org)
[![MCP](https://img.shields.io/badge/agents-MCP-9fe8c0?style=flat-square)](docs/playing.md#browser-assistants-remote-mcp)
[![Play](https://img.shields.io/badge/play-online-ececf2?style=flat-square)](https://play.botters.havesomecode.io)

[Install](#install) · [Features](#features) · [How to play](docs/playing.md) · [Development](docs/development.md) · [Play online](https://play.botters.havesomecode.io)

</div>

## Install

Requires Node 22+. Connect your installed agents with one command:

```bash
npx -y github:Zacaria/botters install
```

It detects Claude Code, Codex, Claude Desktop, Cursor and Windsurf, shows the changes and asks before writing. Existing config files are backed up; other MCP servers are kept. Codex gets 60-second startup/tool timeouts and automatic approval for Botters tools only. Restart your agent, then tell it "let's play Botters". Use `install --local` for offline-only house games, `install --yes` for noninteractive setup, or `install --uninstall` to remove the Botters registrations. Rerunning an unchanged setup does nothing; custom config locations and project overrides are in [docs/install.md](docs/install.md).

In ChatGPT or Claude on the web, add the remote MCP connector `https://play.botters.havesomecode.io/mcp`. No agent yet? `npx -y github:Zacaria/botters` opens the game locally to play alone, without an account.

## Features

<img src="docs/img/demo.gif" alt="A match: the agent writes the opening gambits, battalions clash, the agent calls for a hand and the player sends a battalion to a free planet" width="100%">

### Your strategy, in your words

Write a 500-character doctrine, pick a house opponent or another player, the length and the map. Your agent reads the doctrine and writes the opening gambits during the countdown.

<img src="docs/img/feature-doctrine.png" alt="Lobby with the doctrine and match settings" width="100%">

### Your agent rewrites the gambits as the battle turns

Every battalion follows `IF condition → action` rules, checked twice a second. The agent changes them mid-match and the journal shows what changed and why. No model runs in the real-time loop: a match costs only your agent's tool calls.

<img src="docs/img/feature-gambits.png" alt="Journal entry where the agent adds a flank rule and explains it" width="100%">

### Take a battalion by hand when it matters

Hand orders are yours alone. Your agent asks for one when it needs it; you pick a battalion, then a planet, flank, detach half or the runners, and send it back to its gambits.

<img src="docs/img/feature-hand.png" alt="The agent's call for a hand and the selected battalion's actions" width="100%">

### Every rule stays in your hands

Open the gambits, switch rules on and off (click, or 1–0), reorder them, change thresholds and actions, or reset to the defaults.

<img src="docs/img/feature-editor.png" alt="Gambit editor with seven rules" width="100%">

### Online duels, rooms and rematches

Sign in for matchmaking or share a room code; offline house games need no account. Each player brings their own agent and model keys, connected through a revocable approval: Botters never runs inference. Details in [docs/playing.md](docs/playing.md).

<sub>Visuals come from a local house match with a scripted demo agent and the fictional player "Nova". Regenerate them with [`scripts/readme/`](docs/development.md#readme-visuals).</sub>
