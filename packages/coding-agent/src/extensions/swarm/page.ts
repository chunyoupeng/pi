import { readFileSync } from "node:fs";
import { join } from "node:path";
import { getExportTemplateDir } from "../../config.ts";

/** Offline shell for the Swarm web dashboard. Live data is fetched as JSON, never inserted into the HTML. */
export function swarmPage(messageLimit = 16_000): string {
	const vendor = join(getExportTemplateDir(), "vendor");
	const scripts = ["marked", "marked-cjk-friendly", "highlight"]
		.map((name) => `<script>${readFileSync(join(vendor, `${name}.min.js`), "utf8")}</script>`)
		.join("\n");
	return String.raw`<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer">
<title>Swarm 观测台 · pi</title>
<style>
:root {
	color-scheme: light;
	--paper: #f3f5f8; --surface: #fff; --soft: #f5f7fa; --line: #e4e8ee;
	--ink: #192330; --muted: #647184; --accent: #076f68; --tint: #e4f5f1;
	--violet: #7756a5; --amber: #915007; --sand: #fff4dd; --error: #b53635;
	--shadow: 0 6px 28px #1e394508, 0 1px 3px #1e394505;
	--pad: clamp(16px, 2.2vw, 34px);
	--mono: ui-monospace, 'SFMono-Regular', Consolas, monospace;
	font: 15px/1.6 -apple-system, BlinkMacSystemFont, 'PingFang SC', 'Microsoft YaHei', sans-serif;
	background: var(--paper); color: var(--ink);
}
@media (prefers-color-scheme: dark) {
	:root {
		color-scheme: dark;
		--paper: #101419; --surface: #181e25; --soft: #212933; --line: #2c3641;
		--ink: #e2e9ee; --muted: #9daebf; --accent: #76dfce; --tint: #193c3b;
		--violet: #c7aff5; --amber: #ffc474; --sand: #402e16; --error: #ff9994;
	}
}
* { box-sizing: border-box; scrollbar-width: thin; scrollbar-color: var(--line) transparent }
body {
	margin: auto; max-width: 1480px; height: 100vh; height: 100dvh;
	padding: 0 var(--pad) var(--pad); display: grid; grid-template-rows: auto minmax(0, 1fr);
}
button, input, select, textarea { font: inherit; color: inherit; background: none; border: 0; padding: 0; min-width: 0 }
button, select, summary { cursor: pointer }
button:disabled { cursor: default; opacity: .45 }
:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px }
[hidden] { display: none !important }
h1, h2, h3, p, dl { margin: 0 }
h1, h2 { font-size: 16px; letter-spacing: .02em }
small, dt, summary { font-size: 12.5px; color: var(--muted) }
time, .count, .mono { font: 12px var(--mono); color: var(--muted) }
.row { display: flex; align-items: center; gap: 10px }
header { height: 72px; justify-content: space-between }
.brand { font: bold 30px/1 Georgia, serif; letter-spacing: -.07em }
.brand::after { content: '.'; color: var(--accent) }
header h1 { border-left: 1px solid var(--line); padding-left: 16px; margin-left: 6px; font-size: 15px }
#status, .state { font-size: 12px; font-weight: 500; color: var(--muted); white-space: nowrap }
#status, .heading .count, .pill { padding: 4px 10px; border-radius: 20px; background: var(--soft) }
.header-right { gap: 8px; flex-wrap: wrap; justify-content: flex-end }
#usage { font: 12px var(--mono); color: var(--muted); white-space: nowrap }
#stop-all {
	font-size: 12px; font-weight: 600; color: var(--muted); padding: 4px 11px; border-radius: 20px;
	border: 1px solid var(--line); background: var(--surface); transition: background .15s, color .15s, border-color .15s;
}
#stop-all:hover { color: var(--error); border-color: var(--error); background: color-mix(in srgb, var(--error) 8%, transparent) }
#stop-all[data-confirm=true] { color: #fff; background: var(--error); border-color: var(--error) }
#status::before, .state::before {
	content: ''; display: inline-block; width: 6px; height: 6px; margin: 0 7px 2px 0;
	background: currentColor; border-radius: 50%;
}
#status[data-status=working] { color: var(--accent); background: var(--tint); padding: 5px 13px }
#status[data-status=waiting] { color: var(--violet); background: color-mix(in srgb, var(--violet) 12%, var(--surface)); padding: 5px 13px }
#status[data-status=offline], #error { color: var(--error) }
[data-state=working] .state { color: var(--accent) }
[data-state=waiting] .state { color: var(--violet) }
[data-state=stopped] .state { color: var(--amber) }
[data-state=error] .state { color: var(--error) }
[data-state=error] .face { outline: 2px solid var(--error); outline-offset: 2px }
main { display: grid; grid-template-columns: clamp(276px, 24vw, 340px) minmax(0, 1fr); gap: 20px; min-height: 0 }
aside { display: flex; flex-direction: column; gap: 16px; min-height: 0 }
.mission, .panel, .board {
	background: var(--surface); border: 1px solid var(--line); border-radius: 20px; box-shadow: var(--shadow);
}
.mission {
	position: relative; overflow: hidden; padding: 22px; flex: none; color: #fff; border: 0;
	background: radial-gradient(ellipse at top right, #2a726e, transparent 78%), #162e38;
}
.mission .night, .resting .mission .orbit { display: none }
.resting .mission { background: radial-gradient(ellipse at 92% 8%, #514c80, transparent 78%), #202a46 }
.resting .mission .night { display: block; width: 108px; right: 4px; top: 0; opacity: 1 }
.resting .label { color: #e0d9ff }
.label { font-size: 11.5px; font-weight: 600; letter-spacing: .14em; color: #a6eade; margin-bottom: 10px }
.mission svg { position: absolute; top: -15px; right: -18px; width: 140px; color: #b1eeda; opacity: .7 }
#swarm-title { font-size: 18px; font-weight: 600; line-height: 1.45; position: relative; overflow-wrap: anywhere }
#swarm-meta { margin-top: 6px; font: 12px/1.4 var(--mono); color: #c7e4df; opacity: .9; position: relative; overflow-wrap: anywhere }
#swarm-counts { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 12px; position: relative }
.stat-chip {
	font: 11.5px var(--mono); padding: 2px 8px; border-radius: 99px;
	background: #ffffff1a; color: #eefaf7;
}
#rest { display: flex; align-items: center; gap: 6px; margin-top: 12px; border-top: 1px solid #ffffff28; padding-top: 10px; color: #e6e1ff; font-size: 12px; position: relative }
#rest button { flex: none; margin-left: auto; font-weight: 600; color: #fff }
#rest button:hover { text-decoration: underline }
.panel { padding: 18px 12px 12px; overflow: auto; flex: 1; min-height: 0 }
.panel .heading { margin: 0 10px 12px }
.heading .count { font-size: 12px; padding: 2px 8px }
.member-wrap { position: relative; display: flex; align-items: center; gap: 2px }
.member {
	position: relative; flex: 1; min-width: 0; padding: 11px 10px; text-align: left; gap: 10px; border-radius: 12px;
	transition: background .18s, box-shadow .18s;
}
.member:hover, .member:focus-visible, .icon:hover { background: var(--soft) }
.member.selected { background: var(--tint) }
.member.spotlight { background: var(--tint); box-shadow: 0 0 0 2px color-mix(in srgb, var(--accent) 45%, transparent) }
.member-text { flex: 1; min-width: 0 }
.member-top { display: flex; align-items: center; gap: 6px; min-width: 0 }
.member strong, .member small { display: block; white-space: nowrap; text-overflow: ellipsis; overflow: hidden }
.member strong { font-size: 13.5px }
.member small { font: 11.5px/1.45 var(--mono); margin-top: 2px }
.member .face { font-size: 12.5px }
.member .state { margin-left: auto; flex: none; font-size: 11.5px }
.role-tag {
	font: 600 10px var(--mono); padding: 1px 5px; border-radius: 5px;
	background: var(--soft); color: var(--muted); flex: none;
}
.quick-at {
	opacity: 0; flex: none; font: 600 12px var(--mono); color: var(--accent); background: var(--tint);
	width: 26px; height: 26px; border-radius: 8px; display: grid; place-items: center;
	transition: opacity .15s, transform .15s, background .15s;
}
.member-wrap:hover .quick-at, .member-wrap:focus-within .quick-at, .quick-at:focus-visible { opacity: 1 }
.quick-at:hover { transform: scale(1.08); background: var(--accent); color: var(--surface) }
.bubble {
	position: absolute; left: 44px; top: -8px; z-index: 4; pointer-events: none;
	max-width: calc(100% - 54px); padding: 3px 9px; border-radius: 12px 12px 12px 3px;
	font-size: 11.5px; font-weight: 600; line-height: 1.45; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
	color: var(--surface); background: var(--ink); box-shadow: 0 4px 12px #10182424;
	opacity: 0; transform: translateY(6px) scale(.86); transition: opacity .2s, transform .24s cubic-bezier(.22,1.4,.36,1);
}
.bubble.show { opacity: 1; transform: translateY(0) scale(1) }
.bubble[data-tone=accent] { background: var(--accent); color: #fff }
.bubble[data-tone=warn] { background: var(--error); color: #fff }
.bubble[data-tone=violet] { background: var(--violet); color: #fff }
[data-state=killed] { filter: grayscale(1); color: var(--muted) }
#archive { border-top: 1px solid var(--line); margin-top: 12px; padding-top: 12px }
summary { padding: 4px 10px }
.face {
	--tint: #f6a278; width: 2.8em; height: 2.8em; flex: none; position: relative;
	background: var(--tint); border-radius: 48% 48% 34% 34%; color: #2a2922;
}
.face::before {
	content: ''; position: absolute; top: 39%; left: 31%; height: 25%; width: 10%;
	background: currentColor; border-radius: 99px; box-shadow: .8em 0;
}
.face::after { content: ''; position: absolute; background: inherit; border-radius: 100%; width: 28%; height: 28%; top: -5%; left: 36% }
.face[data-look='1'] { --tint: #8fc8b8; border-radius: 28% }
.face[data-look='1']::after { width: 60%; left: 20%; border-radius: .2em; top: -10% }
.face[data-look='2'] { --tint: #b7b2ee; border-radius: 50% }
.face[data-look='2']::after { left: 7%; box-shadow: 1.61em 0 var(--tint) }
.face[data-look='3'] { --tint: #eac766; border-radius: 48% 30% 48% 30% }
.face[data-look='3']::after { left: 60%; top: -9%; transform: rotate(32deg); border-radius: 80% 10% }
.face[data-look='4'] { --tint: #95c1e2; border-radius: 50% 50% 20% 20% }
.face[data-look='4']::after { width: 40%; left: 30%; top: -8% }
.face[data-look='5'] { --tint: #e9abbf; border-radius: 32% 46% }
.face[data-look='5']::after { left: 12%; border-radius: 25% }
[data-state=killed] .face::before { transform: scaleY(.21) }
[data-state=waiting] .face::before {
	left: 23%; top: 47%; width: 22%; height: 10%; background: transparent; border-radius: 0 0 1em 1em;
	box-shadow: 0 .12em currentColor, .9em .12em var(--tint), .9em .24em currentColor;
}
.unread { position: absolute; bottom: -.28em; right: -.4em; color: var(--surface); background: var(--accent); border-radius: 12px; padding: 1px 4px; border: 2px solid var(--surface); font: bold 10px/1.2 var(--mono) }
@media (prefers-reduced-motion: no-preference) {
	[data-state=working] .face { animation: float 2.8s ease-in-out infinite }
	[data-state=working] .face::before { animation: blink 4.8s infinite }
	.member-wrap:nth-child(even) .face, .member-wrap:nth-child(even) .face::before { animation-delay: -1.3s }
	.face[data-react=pinged] { animation: pingJump .65s cubic-bezier(.22,1.5,.36,1) 2, pingRing .9s ease-out 2 }
	.face[data-react=talking] { animation: talkNod .42s ease-in-out 2 }
	.face[data-react=spawned], .face[data-react=awake] { animation: spawnPop .55s cubic-bezier(.2,1.5,.35,1) }
	.face[data-react=oops] { animation: dizzy .55s ease-in-out 2 }
	.face[data-react=poked] { animation: pokeHop .45s cubic-bezier(.22,1.5,.36,1) }
	.pulse-dot { animation: pulse 1.6s ease-in-out infinite }
	@keyframes float { 50% { transform: translateY(-3px) rotate(4deg) } }
	@keyframes blink { 0%, 44%, 48%, 100% { transform: none } 46% { transform: scaleY(.1) } }
	@keyframes pingJump { 0%, 100% { transform: none } 35% { transform: translateY(-7px) scale(1.1) rotate(-7deg) } 70% { transform: translateY(-2px) rotate(6deg) } }
	@keyframes pingRing { 0% { box-shadow: 0 0 0 0 color-mix(in srgb, var(--accent) 60%, transparent) } 100% { box-shadow: 0 0 0 11px transparent } }
	@keyframes talkNod { 0%, 100% { transform: none } 50% { transform: translateY(-3px) scale(1.06, .95) } }
	@keyframes spawnPop { 0% { transform: scale(.35) rotate(-12deg) } 60% { transform: scale(1.14) rotate(5deg) } 100% { transform: none } }
	@keyframes dizzy { 0%, 100% { transform: none } 30% { transform: rotate(-12deg) translateX(-2px) } 70% { transform: rotate(12deg) translateX(2px) } }
	@keyframes pokeHop { 0%, 100% { transform: none } 45% { transform: translateY(-6px) scale(1.12) rotate(8deg) } }
	@keyframes pulse { 0%, 100% { opacity: 1; transform: scale(1) } 50% { opacity: .45; transform: scale(.78) } }
}
.pools-panel { flex: none; padding: 14px 14px 12px; max-height: 24dvh; overflow: auto }
.pools-panel .heading { margin: 0 2px 10px }
#pools { display: flex; flex-direction: column; gap: 8px }
.pool-item { padding: 9px 10px; border-radius: 12px; background: var(--soft); font-size: 12.5px }
.pool-bar { height: 6px; border-radius: 99px; background: var(--line); overflow: hidden; margin: 7px 0 5px }
.pool-fill { height: 100%; background: var(--accent); border-radius: 99px; transition: width .25s }
.pool-meta { font: 11.5px var(--mono); color: var(--muted) }
.board { display: flex; flex-direction: column; min-height: 0; overflow: hidden }
.board .heading { padding: 14px var(--pad); border-bottom: 1px solid var(--line); flex-wrap: wrap; gap: 10px }
.tabs { display: flex; gap: 4px; background: var(--soft); padding: 3px; border-radius: 11px; flex: none }
.tab {
	padding: 5px 12px; border-radius: 8px; font-size: 13px; font-weight: 600; color: var(--muted);
	display: inline-flex; align-items: center; gap: 6px; transition: background .15s, color .15s;
}
.tab:hover { color: var(--ink) }
.tab[aria-selected=true] { background: var(--surface); color: var(--accent); box-shadow: 0 1px 3px #10182414 }
.tab .badge {
	font: 600 11px var(--mono); padding: 1px 6px; border-radius: 99px;
	background: var(--soft); color: var(--muted);
}
.tab[aria-selected=true] .badge { background: var(--tint); color: var(--accent) }
.controls { margin-left: auto; flex-wrap: wrap }
.search, select, .icon, .toggle-btn {
	height: 32px; border-radius: 9px; color: var(--muted); font-size: 12.5px;
}
.search, select, .toggle-btn { border: 1px solid var(--line); background: var(--surface); padding: 0 9px }
.search { flex: 1; min-width: 90px; max-width: 210px; gap: 7px; background: var(--soft) }
.search input { width: 100%; color: var(--ink) }
.search input:focus-visible, textarea:focus-visible { outline: none }
.search:focus-within, .compose:focus-within { border-color: var(--accent); box-shadow: 0 0 0 3px var(--tint) }
.icon { display: grid; place-items: center; width: 32px }
.toggle-btn[aria-pressed=true], #author:has(option:checked:not([value=""])) { color: var(--accent); background: var(--tint); border-color: transparent }
.view-pane { flex: 1; min-height: 0; position: relative; display: flex; flex-direction: column }
#agents-scroll, #inspector-scroll, #log { flex: 1; min-height: 0; overflow: auto; overscroll-behavior: contain; padding: 18px var(--pad) }
#log { padding-block: 0 }
#agents-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 360px), 1fr)); gap: 16px; align-items: start }
.agent-card {
	border: 1px solid var(--line); border-radius: 16px; padding: 16px; background: var(--surface);
	display: flex; flex-direction: column; gap: 11px; transition: border-color .18s, box-shadow .18s;
}
.agent-card[data-state=working] { border-color: color-mix(in srgb, var(--accent) 45%, var(--line)); box-shadow: 0 4px 18px color-mix(in srgb, var(--accent) 8%, transparent) }
.agent-card[data-state=error] { border-color: color-mix(in srgb, var(--error) 50%, var(--line)) }
.agent-card-head { display: flex; align-items: center; gap: 11px }
.agent-card-head .face { font-size: 13px }
.agent-card-title { flex: 1; min-width: 0 }
.agent-card-title strong { font-size: 15px }
.agent-card-meta { font: 11.5px/1.45 var(--mono); color: var(--muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis }
.activity-box {
	display: flex; align-items: flex-start; gap: 8px; padding: 9px 11px; border-radius: 11px;
	background: var(--soft); font: 12.5px/1.45 var(--mono); color: var(--ink); overflow-wrap: anywhere;
}
.activity-box[data-tone=working] { background: var(--tint); color: var(--accent); font-weight: 600 }
.activity-box[data-tone=error] { background: color-mix(in srgb, var(--error) 10%, var(--surface)); color: var(--error) }
.activity-box[data-tone=warn] { background: var(--sand); color: var(--amber) }
.pulse-dot { width: 8px; height: 8px; border-radius: 50%; background: currentColor; flex: none; margin-top: 5px }
.agent-brief {
	font-size: 13px; color: var(--muted); line-height: 1.5;
	display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden;
}
.mini-timeline {
	display: flex; flex-direction: column; gap: 5px; padding: 9px 10px; border-radius: 11px;
	background: var(--soft); max-height: 175px; overflow: auto;
}
.tx-row { display: flex; align-items: baseline; gap: 7px; font-size: 12px; line-height: 1.45 }
.tx-time { font: 11px var(--mono); color: var(--muted); flex: none }
.tx-kind {
	font: 600 10px var(--mono); text-transform: uppercase; padding: 1px 5px; border-radius: 5px; flex: none;
	background: var(--surface); color: var(--muted); border: 1px solid var(--line);
}
.tx-kind[data-kind=tool] { color: var(--accent); background: var(--tint); border-color: transparent }
.tx-kind[data-kind=error] { color: var(--error); background: color-mix(in srgb, var(--error) 12%, var(--surface)); border-color: transparent }
.tx-kind[data-kind=prompt] { color: var(--violet); background: color-mix(in srgb, var(--violet) 12%, var(--surface)); border-color: transparent }
.tx-summary { font-family: var(--mono); font-size: 11.5px; color: var(--ink); overflow-wrap: anywhere; white-space: pre-wrap }
.tx-summary.prose { font-family: inherit; font-size: 12.5px }
.agent-card-foot { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; border-top: 1px solid var(--line); padding-top: 9px }
.card-btn {
	font-size: 12px; font-weight: 600; padding: 4px 9px; border-radius: 8px;
	background: var(--soft); color: var(--ink); transition: background .15s, color .15s;
}
.card-btn:hover { background: var(--tint); color: var(--accent) }
.card-btn.primary { background: var(--tint); color: var(--accent) }
.card-btn.danger { color: var(--error) }
.card-btn.danger:hover { background: color-mix(in srgb, var(--error) 12%, var(--surface)); color: var(--error) }
.inspector-head {
	display: flex; align-items: center; gap: 14px; flex-wrap: wrap; padding-bottom: 14px;
	border-bottom: 1px solid var(--line); margin-bottom: 14px;
}
.inspector-head .face { font-size: 15px }
.inspector-facts {
	display: grid; grid-template-columns: repeat(auto-fit, minmax(210px, 1fr)); gap: 8px 16px;
	padding: 12px 14px; border-radius: 12px; background: var(--soft); margin-bottom: 14px; font-size: 12.5px;
}
.fact-cell small { display: block; font-size: 11px }
.fact-cell span { font: 12.5px var(--mono); color: var(--ink); overflow-wrap: anywhere }
.inspector-section { margin-bottom: 14px }
.inspector-section h3 { font-size: 13px; color: var(--muted); margin-bottom: 6px }
.inspector-brief { padding: 11px 14px; border-radius: 12px; background: var(--soft); font-size: 13.5px }
.inspector-stream { display: flex; flex-direction: column; gap: 8px }
.inspector-item { padding: 9px 12px; border-radius: 11px; background: var(--soft); border-left: 3px solid var(--line) }
.inspector-item[data-kind=tool] { border-left-color: var(--accent) }
.inspector-item[data-kind=error] { border-left-color: var(--error); background: color-mix(in srgb, var(--error) 8%, var(--surface)) }
.inspector-item[data-kind=prompt] { border-left-color: var(--violet) }
.inspector-item .row { margin-bottom: 4px }
#empty, #agents-empty, #inspector-empty { text-align: center; padding: 10vh 16px; color: var(--muted); font-size: 14px }
article { display: flex; gap: 15px; padding: 20px 0 }
article:not([hidden]) ~ article { border-top: 1px solid var(--line) }
article .face, .initial { font-size: 12px; margin-top: 2px }
article .face { cursor: pointer }
article .face:hover { outline: 2px solid var(--accent); outline-offset: 2px }
.initial {
	width: 2.8em; line-height: 2.8em; text-align: center; flex: none; align-self: flex-start;
	background: var(--soft); border-radius: 50%; color: var(--muted); font-weight: bold;
}
.human .initial { background: var(--tint); color: var(--accent) }
article > div { flex: 1; min-width: 0 }
article .row { flex-wrap: wrap; gap: 4px 8px }
article .count { margin-left: auto }
article .md { margin-top: 6px }
.system { color: var(--muted); font-size: 13px; padding: 13px 0 }
.brief-entry { background: color-mix(in srgb, var(--tint) 30%, transparent); border-radius: 10px; padding: 14px 12px; margin: 4px -12px }
.kind-tag { font-size: 11px; font-weight: 600; padding: 1px 6px; border-radius: 6px; background: var(--soft); color: var(--muted) }
.kind-tag.brief { background: var(--tint); color: var(--accent) }
.kind-tag.mentions { background: color-mix(in srgb, var(--violet) 12%, var(--surface)); color: var(--violet); font-family: var(--mono) }
.mention-chip { cursor: pointer; transition: filter .15s }
.mention-chip:hover { filter: brightness(.92) }
.md { line-height: 1.7; overflow-wrap: anywhere }
.md :is(p,ul,ol,pre,blockquote,table,hr,.code-block,h1,h2,h3,h4,h5,h6) { margin: .68em 0 }
.md :is(h1,h2,h3,h4,h5,h6) { font-size: 1.05em; line-height: 1.45; margin-top: 1.1em }
.md h1 { font-size: 1.35em }
.md h2 { font-size: 1.2em }
.md :is(ul,ol) { padding-left: 1.55em }
.md li::marker, .md a { color: var(--accent) }
.md blockquote { border-left: 3px solid var(--accent); color: var(--muted); padding: .2em 1em }
.md hr { border: 0; border-top: 1px solid var(--line) }
.md table { display: block; max-width: 100%; width: fit-content; overflow: auto; border-collapse: collapse; font-size: .92em }
.md :is(td,th) { padding: 5px 12px; border: 1px solid var(--line); min-width: 5em }
.md th { background: var(--soft) }
.md :first-child { margin-top: 0 }
.md :last-child { margin-bottom: 0 }
mark, .md :not(pre) > code { padding: .1em .3em; border-radius: 5px }
mark { color: var(--accent); background: var(--tint) }
.md code { font: .9em/1.6 var(--mono) }
.md :not(pre) > code { color: var(--violet); background: var(--soft) }
.code-block { overflow: hidden; border-radius: 12px; background: #192431; color: #e0e9f2; font: 13.5px/1.6 var(--mono) }
.code-block .row { justify-content: space-between; padding: 6px 14px; font-size: 12px; background: #ffffff09; color: #b7c7d8 }
.code-block button:hover { color: #fff }
.md pre { overflow: auto; margin: 0; padding: 13px 15px; tab-size: 4 }
.hljs-comment, .hljs-quote { color: #92a4b9 }
.hljs-keyword, .hljs-selector-tag, .hljs-literal { color: #dcadff }
.hljs-string, .hljs-attr, .hljs-regexp { color: #93debc }
.hljs-title, .hljs-built_in, .hljs-name { color: #8ccaff }
.hljs-number, .hljs-variable, .hljs-type { color: #fac48d }
#latest {
	position: absolute; bottom: 12px; left: 50%; transform: translateX(-50%); color: var(--surface);
	background: var(--ink); padding: 6px 14px; border-radius: 24px; font-size: 13px;
}
form { padding: 10px var(--pad) 16px; border-top: 1px solid var(--line) }
.compose { border: 1px solid var(--line); border-radius: 14px; padding: 9px; background: var(--soft); gap: 6px; align-items: flex-end }
textarea { resize: none; flex: 1; padding: 6px; line-height: 1.5; field-sizing: content; max-height: 7em }
.send { background: var(--accent); color: var(--surface); padding: 7px 15px; border-radius: 9px; font-size: 13.5px; font-weight: 600 }
.send:hover:not(:disabled) { filter: brightness(1.1) }
#steer {
	font-size: 12px; color: var(--muted); padding: 2px 9px; border-radius: 99px;
	border: 1px solid var(--line); background: var(--surface); transition: all .15s;
}
#steer[aria-pressed=true] { color: var(--accent); background: var(--tint); border-color: transparent; font-weight: 600 }
#error, #hint { font-size: 12px; margin-top: 7px }
#hint { display: flex; justify-content: space-between; color: var(--muted); gap: 8px; flex-wrap: wrap }
.reading { padding: 0; display: block; max-width: none }
.reading header, .reading aside, .reading form, .reading .expand, body:not(.reading) .shrink { display: none }
.reading main { display: block; height: 100% }
.reading .board { height: 100%; border: 0; border-radius: 0 }
@media (max-width: 960px) {
	:root { --pad: 14px }
	main { gap: 14px; grid-template-columns: 246px minmax(0, 1fr) }
}
@media (max-width: 760px) {
	body { padding: 0 }
	header { height: 52px; padding: 0 var(--pad) }
	main { display: flex; flex-direction: column; gap: 8px }
	aside { flex: none; padding: 0 var(--pad); gap: 8px }
	.mission { padding: 12px 14px; border-radius: 12px }
	.mission svg, .panel .heading, .pools-panel, #usage, #hint > span { display: none }
	.panel { padding: 0; border: 0; background: none; box-shadow: none; flex: auto }
	#roster { display: flex; overflow-x: auto; scrollbar-width: none }
	#members, #departed { display: flex; gap: 8px }
	.member { background: var(--surface); padding: 6px 10px }
	.quick-at { opacity: 1 }
	.board { flex: 1; border-width: 1px 0 0; border-radius: 16px 16px 0 0 }
	.search input, textarea { font-size: 16px }
}
</style>
</head>
<body>
<header class="row">
	<div class="row"><span class="brand">pi</span><h1>Swarm 观测台</h1></div>
	<div class="row header-right">
		<span id="usage" class="pill" hidden></span>
		<span id="status" role="status">连接中</span>
		<button id="stop-all" type="button" hidden>停止运行中</button>
	</div>
</header>
<main>
	<aside aria-label="Swarm 成员">
		<section class="mission">
			<div class="label">SWARM 任务</div>
			<svg class="night" viewBox="0 0 108 64" aria-hidden="true">
				<circle cx="73" cy="28" r="25" fill="#ffefb3" opacity=".06"/>
				<path d="M77 10a18 18 0 1 0 13 28A20 20 0 0 1 77 10" fill="#ffe6a6"/>
				<g fill="#f4eaff">
					<path d="m35 15 1.5 5 4.5 1.5-4.5 1.5-1.5 5-1.5-5-4.5-1.5 4.5-1.5Z"/>
					<circle cx="19" cy="31" r="1.5"/><circle cx="47" cy="9" r="1"/><circle cx="96" cy="16" r="2"/>
				</g>
			</svg>
			<svg class="orbit" viewBox="0 0 170 84" fill="none" aria-hidden="true">
				<g stroke="currentColor" stroke-width=".8" transform="rotate(-18 85 42)">
					<ellipse cx="85" cy="42" rx="84" ry="22"/>
					<ellipse cx="85" cy="42" rx="58" ry="35" stroke-dasharray="2 4"/>
					<circle cx="85" cy="42" r="32"/>
					<circle cx="27" cy="42" r="4" fill="currentColor"/>
					<circle cx="143" cy="58" r="6" fill="#ffbe85" stroke="none"/>
				</g>
				<circle cx="85" cy="42" r="11" fill="currentColor"/>
			</svg>
			<div id="swarm-title">正在同步…</div>
			<div id="swarm-meta"></div>
			<div id="swarm-counts"></div>
			<div id="rest" hidden><span id="rest-label">全员待命 · @worker 可唤醒</span><button type="button" id="compose-rest">发消息 →</button></div>
		</section>
		<section class="panel">
			<div class="row heading"><h2>Agent 列表</h2><span class="count" id="size">0</span></div>
			<div id="roster">
				<div id="members"></div>
				<details id="archive" hidden><summary id="archived"></summary><div id="departed"></div></details>
			</div>
		</section>
		<section class="panel pools-panel" id="pools-panel" hidden>
			<div class="row heading"><h2>任务池进度</h2><span class="count" id="pools-count">0</span></div>
			<div id="pools"></div>
		</section>
	</aside>
	<section class="board">
		<div class="row heading">
			<div class="tabs" role="tablist" aria-label="视图切换">
				<button id="tab-agents" class="tab" type="button" role="tab" aria-selected="true" data-tab="agents">
					Agent 动态 <span class="badge" id="agents-badge">0</span>
				</button>
				<button id="tab-board" class="tab" type="button" role="tab" aria-selected="false" data-tab="board">
					共享白板 <span class="badge" id="board-badge">0</span>
				</button>
				<button id="tab-inspector" class="tab" type="button" role="tab" aria-selected="false" data-tab="inspector">
					轨迹详情 <span class="badge" id="inspector-badge" hidden></span>
				</button>
			</div>
			<div class="row controls" id="agents-controls">
				<button id="only-working" class="toggle-btn" type="button" aria-pressed="false" title="只看正在执行的 Agent">仅执行中</button>
			</div>
			<div class="row controls" id="board-controls" hidden>
				<label class="search row">
					<svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true">
						<circle cx="8" cy="8" r="6"/><path d="m12 12 6 6"/>
					</svg>
					<input id="search" type="search" aria-label="搜索白板" placeholder="搜索白板">
				</label>
				<select id="author" aria-label="按发帖人筛选">
					<option value="">全部成员</option>
					<option value="user">@user</option>
					<option value="coordinator">@coordinator</option>
				</select>
				<button id="noise" class="toggle-btn" type="button" aria-pressed="true" title="显示或隐藏系统消息">系统消息</button>
				<button id="recent" class="toggle-btn" type="button" aria-pressed="false" title="只显示最新一条匹配消息">最新一条</button>
			</div>
			<div class="row controls" id="inspector-controls" hidden>
				<select id="inspect-select" aria-label="选择要检查的 Agent"></select>
			</div>
			<button id="focus" class="icon" type="button" aria-label="专注模式" aria-pressed="false" title="专注模式">
				<svg width="17" height="17" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true">
					<path class="expand" d="M7 3H3v4m10-4h4v4M3 13v4h4m6 0h4v-4"/>
					<path class="shrink" d="M3 7h4V3m6 0v4h4M3 13h4v4m6 0v-4h4"/>
				</svg>
			</button>
		</div>
		<div id="agents-view" class="view-pane">
			<div id="agents-scroll">
				<div id="agents-grid"></div>
				<p id="agents-empty" hidden>尚无活跃 Worker。回到 Pi 对话用 /swarm 或 swarm 工具启动并行 Agent。</p>
			</div>
		</div>
		<div id="board-view" class="view-pane" hidden>
			<div id="log" role="log" tabindex="0" aria-label="共享白板记录"><p id="empty" hidden></p></div>
			<button id="latest" type="button" hidden>回到最新 ↓</button>
		</div>
		<div id="inspector-view" class="view-pane" hidden>
			<div id="inspector-scroll">
				<div id="inspector-body" hidden></div>
				<p id="inspector-empty">点击左侧任意 Worker 或卡片上的“完整轨迹”，实时查看它的工具调用与输出。</p>
			</div>
		</div>
		<form id="form">
			<div class="row compose">
				<textarea id="text" aria-label="发送到白板" aria-describedby="hint" placeholder="连接中…" rows="1" maxlength="${messageLimit}" disabled></textarea>
				<button class="send" id="send" type="submit" title="Enter 发送，Shift + Enter 换行" disabled>发送 ↑</button>
			</div>
			<div id="hint" hidden>
				<div class="row">
					<button id="steer" type="button" aria-pressed="false" title="向正在工作的 Worker 插队发送消息">插队提醒</button>
					<small id="hint-text">@worker 或 @all 可唤醒或跟进对应 Agent</small>
				</div>
				<span>Enter 发送 · Shift + Enter 换行</span>
			</div>
			<p id="error" role="alert" hidden></p>
		</form>
	</section>
</main>
${scripts}
<script>
const $ = id => document.getElementById(id);
const clock = new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const stateLabels = { working: '执行中', waiting: '待命', stopped: '已停止', killed: '已终止', error: '异常' };
const stopReasonLabels = { idle: '正常结束', max_turns: '达到轮次上限', error: '执行异常', aborted: '已中断' };
const kindLabels = { prompt: 'PROMPT', tool: 'TOOL', text: 'TEXT', error: 'ERROR' };

const log = $('log'), text = $('text'), authorFilter = $('author'), inspectSelect = $('inspect-select');
const roster = new Map();
const agentCards = new Map();
let currentSwarmId = null, currentSwarm = null, inspectedName = null, activeTab = 'agents';
let lastSeq = 0, matches = 0, query = '', sending = false, hydrated = false;
let single = false, lastMatch, onlyWorking = false, steerMode = false;
let pollInFlight = false, pollQueued = false, pollTimer, stopConfirmTimer, sseConnected = false;
let mentionRegex = buildMentionRegex();

function element(tag, className, content) {
	const node = document.createElement(tag);
	if (className) node.className = className;
	if (content !== undefined) node.textContent = content;
	return node;
}

function formatTokens(n) {
	if (!n) return '0';
	if (n >= 1000000) return (n / 1000000).toFixed(1) + 'M';
	if (n >= 1000) return (n / 1000).toFixed(1) + 'k';
	return String(n);
}

function formatCost(cost) {
	if (!cost || cost <= 0) return '';
	return cost < 0.01 ? '$' + cost.toFixed(4) : '$' + cost.toFixed(2);
}

function formatModel(member) {
	if (!member.model) return '';
	return member.thinkingLevel && member.thinkingLevel !== 'off'
		? member.model + ':' + member.thinkingLevel
		: member.model;
}

function displayState(member) {
	if (member.state === 'killed') return 'killed';
	if (member.state !== 'working' && member.lastStopReason === 'error') return 'error';
	return member.state;
}

function buildMentionRegex() {
	const known = [...roster.keys(), 'coordinator', 'all']
		.filter((v, i, arr) => v && arr.indexOf(v) === i)
		.sort((a, b) => b.length - a.length)
		.map(name => name.replace(/[.*+?^$()|[\]\\{}]/g, '\\$&'));
	return new RegExp('(@(?:' + known.join('|') + '|[a-z0-9][a-z0-9_-]*))', 'gi');
}

function face(look) {
	const icon = element('span', 'face');
	icon.dataset.look = String(look);
	icon.setAttribute('aria-hidden', 'true');
	return icon;
}

function insertMention(name) {
	if (text.disabled || sending) return;
	const token = '@' + name + ' ';
	if (text.value.length - (text.selectionEnd - text.selectionStart) + token.length > text.maxLength) return;
	text.setRangeText(token, text.selectionStart, text.selectionEnd, 'end');
	text.focus();
	updateSend();
}

function reactMember(name, kind, message, tone = '', durationMs = 3800) {
	const item = roster.get(name);
	if (!item || item.member?.state === 'killed') return;
	const { faceEl, bubble } = item;
	clearTimeout(item.reactTimer);
	clearTimeout(item.bubbleTimer);
	delete faceEl.dataset.react;
	void faceEl.offsetWidth;
	faceEl.dataset.react = kind;
	item.reactTimer = setTimeout(() => { delete faceEl.dataset.react; }, 2200);
	if (message) {
		bubble.textContent = message;
		bubble.dataset.tone = tone;
		bubble.classList.add('show');
		item.bubbleTimer = setTimeout(() => bubble.classList.remove('show'), durationMs);
	}
}

function spotlightMember(name, message) {
	const item = roster.get(name);
	if (!item) return;
	clearTimeout(item.spotTimer);
	item.button.classList.add('spotlight');
	item.button.scrollIntoView({ block: 'nearest', behavior: reducedMotion.matches ? 'instant' : 'smooth' });
	item.spotTimer = setTimeout(() => item.button.classList.remove('spotlight'), 1800);
	reactMember(name, 'poked', message || stateLabels[displayState(item.member)], 'accent', 2200);
}

marked.use({
	breaks: true,
	tokenizer: {
		html() { return undefined; },
		tag() { return undefined; },
		emStrong: markedCjkFriendly().tokenizer.emStrong
	}
});

function codeBlock(token) {
	const block = element('div', 'code-block');
	const language = token.lang?.split(/\s+/)[0] || 'text';
	const bar = element('div', 'row');
	const copy = element('button', '', '复制');
	copy.type = 'button';
	copy.onclick = async () => {
		try {
			await navigator.clipboard.writeText(token.text);
			copy.textContent = '已复制';
		} catch {
			copy.textContent = '复制失败';
		}
		setTimeout(() => { copy.textContent = '复制'; }, 1600);
	};
	bar.append(element('span', '', language), copy);
	const pre = element('pre', '');
	const code = element('code', '', token.text);
	pre.append(code);
	if (hljs.getLanguage(language)) {
		code.className = 'language-' + language;
		hljs.highlightElement(code);
	}
	block.append(bar, pre);
	return block;
}

function renderTokens(parent, tokens) {
	for (const token of tokens) {
		let node;
		switch (token.type) {
			case 'space': case 'def': continue;
			case 'text':
				if (token.tokens) { renderTokens(parent, token.tokens); continue; }
				for (const [index, part] of token.text.split(mentionRegex).entries()) {
					if (index % 2) {
						const chip = element('mark', 'mention-chip', part);
						const targetName = part.slice(1).toLowerCase();
						if (roster.has(targetName)) {
							chip.title = '查看 @' + targetName;
							chip.onclick = () => {
								spotlightMember(targetName);
								if (roster.get(targetName)?.member?.role === 'worker') openInspector(targetName);
							};
						}
						parent.append(chip);
					} else {
						parent.append(part);
					}
				}
				continue;
			case 'escape': case 'html': case 'image':
				parent.append(token.text);
				continue;
			case 'link': {
				const url = URL.parse(token.href);
				if (!url || !['https:', 'http:'].includes(url.protocol)) {
					renderTokens(parent, token.tokens);
					continue;
				}
				node = element('a', '');
				node.href = url.href;
				node.target = '_blank';
				node.rel = 'noopener noreferrer';
				break;
			}
			case 'code': parent.append(codeBlock(token)); continue;
			case 'codespan': parent.append(element('code', '', token.text)); continue;
			case 'list':
				node = element(token.ordered ? 'ol' : 'ul', '');
				if (token.ordered) node.start = token.start;
				renderTokens(node, token.items);
				parent.append(node);
				continue;
			case 'checkbox':
				node = element('input', '');
				node.type = 'checkbox';
				node.disabled = true;
				node.checked = token.checked;
				break;
			case 'table':
				node = element('table', '');
				for (const cells of [token.header, ...token.rows]) {
					const row = node.insertRow();
					for (const cell of cells) {
						const item = element(cell.header ? 'th' : 'td', '');
						item.style.textAlign = cell.align || 'left';
						renderTokens(item, cell.tokens);
						row.append(item);
					}
				}
				break;
			case 'heading': node = element('h' + token.depth, ''); break;
			case 'paragraph': node = element('p', ''); break;
			case 'list_item': node = element('li', ''); break;
			case 'blockquote': case 'br': case 'hr': case 'em': case 'strong': case 'del':
				node = element(token.type, '');
				break;
			default: parent.append(token.raw); continue;
		}
		if (token.tokens) renderTokens(node, token.tokens);
		parent.append(node);
	}
}

function markdown(node, source) {
	try {
		node.replaceChildren();
		renderTokens(node, marked.lexer(source || ''));
	} catch {
		node.textContent = source || '';
	}
}
function setTab(tab) {
	activeTab = tab;
	for (const id of ['agents', 'board', 'inspector']) {
		const active = id === tab;
		$('tab-' + id).setAttribute('aria-selected', String(active));
		$(id + '-view').hidden = !active;
		$(id + '-controls').hidden = !active;
	}
	if (tab === 'board' && !single) toBottom();
	if (tab === 'inspector') {
		if (!inspectedName && currentSwarm) {
			const firstWorker = currentSwarm.members.find(m => m.role === 'worker' && m.state !== 'killed')
				|| currentSwarm.members.find(m => m.role === 'worker');
			if (firstWorker) inspectedName = firstWorker.name;
		}
		if (inspectedName) {
			inspectSelect.value = inspectedName;
			schedulePoll(0);
		}
	}
}

function openInspector(name) {
	const entry = roster.get(name);
	if (!entry || entry.member?.role !== 'worker') {
		authorFilter.value = name;
		setTab('board');
		filterEntries();
		return;
	}
	inspectedName = name;
	$('inspector-badge').textContent = '@' + name;
	$('inspector-badge').hidden = false;
	for (const [k, item] of roster) item.button.classList.toggle('selected', k === name);
	setTab('inspector');
}

function activitySummary(member) {
	if (member.state === 'working') {
		if (member.currentActivity) return member.currentActivity;
		if (member.currentTask) return '任务 #' + member.currentTask.index + ': ' + member.currentTask.task;
		return '运行中…';
	}
	if (member.state === 'killed') return '已终止';
	if (member.lastError) return '错误: ' + member.lastError;
	if (member.lastStopReason && member.lastStopReason !== 'idle') {
		return stopReasonLabels[member.lastStopReason] || member.lastStopReason;
	}
	if (member.currentTask) return '任务 #' + member.currentTask.index;
	return member.role === 'coordinator' ? formatModel(member) : '待命 · ' + (member.usage?.turns || 0) + ' 轮';
}

function renderTranscriptMini(container, items) {
	const key = items.length ? items[items.length - 1].timestamp + ':' + items.length + ':' + items[items.length - 1].summary : '';
	if (container.dataset.txKey === key) return;
	container.dataset.txKey = key;
	const follow = container.scrollHeight - container.scrollTop - container.clientHeight < 28;
	container.replaceChildren();
	for (const item of items) {
		const row = element('div', 'tx-row');
		const kind = element('span', 'tx-kind', kindLabels[item.kind] || item.kind);
		kind.dataset.kind = item.kind;
		const summary = element('span', item.kind === 'text' ? 'tx-summary prose' : 'tx-summary', item.summary);
		row.append(element('span', 'tx-time', clock.format(item.timestamp)), kind, summary);
		container.append(row);
	}
	if (follow) container.scrollTop = container.scrollHeight;
}

function updateRoster(members) {
	let changed = false;
	const present = new Set();
	for (const member of members) {
		const { name, state } = member;
		present.add(name);
		if (!roster.has(name)) {
			changed = true;
			const look = roster.size % 6;
			const wrap = element('div', 'member-wrap');
			const button = element('button', 'row member');
			button.type = 'button';
			const faceEl = face(look);
			const badge = element('span', 'unread');
			faceEl.append(badge);
			const textBox = element('div', 'member-text');
			const topRow = element('div', 'member-top');
			const nameEl = element('strong', '', '@' + name);
			const roleTag = element('span', 'role-tag', member.role === 'coordinator' ? 'coord' : member.workspace);
			topRow.append(nameEl, roleTag);
			const subEl = element('small', '');
			textBox.append(topRow, subEl);
			const stateEl = element('span', 'state');
			button.append(faceEl, textBox, stateEl);
			button.onclick = () => {
				if (member.role === 'worker') openInspector(name);
				else {
					authorFilter.value = name;
					setTab('board');
					filterEntries();
				}
			};
			const quickAt = element('button', 'quick-at', '@');
			quickAt.type = 'button';
			quickAt.title = '快速 @' + name;
			quickAt.setAttribute('aria-label', '快速 @' + name);
			quickAt.onclick = () => {
				insertMention(name);
				reactMember(name, 'poked', '已插入 @' + name, 'accent', 1800);
			};
			const bubble = element('div', 'bubble');
			bubble.setAttribute('aria-hidden', 'true');
			wrap.append(button, quickAt, bubble);
			const authorOption = new Option('@' + name, name);
			if (name !== 'coordinator') authorFilter.add(authorOption);
			const inspectOption = member.role === 'worker' ? new Option('@' + name, name) : null;
			if (inspectOption) inspectSelect.add(inspectOption);
			roster.set(name, { look, wrap, button, faceEl, stateEl, subEl, quickAt, bubble, badge, authorOption, inspectOption });
		}
		const item = roster.get(name);
		const previous = item.member;
		const group = state === 'killed' ? $('departed') : $('members');
		if (item.wrap.parentNode !== group) group.append(item.wrap);
		const mode = displayState(member);
		item.button.dataset.state = mode;
		item.button.classList.toggle('selected', inspectedName === name && activeTab === 'inspector');
		item.stateEl.textContent = stateLabels[mode] || mode;
		item.quickAt.hidden = state === 'killed';
		item.badge.hidden = !member.unreadCount || state === 'killed';
		item.badge.textContent = member.unreadCount > 99 ? '99+' : String(member.unreadCount);
		item.subEl.textContent = activitySummary(member);
		item.subEl.title = item.subEl.textContent;
		item.member = member;
		if (hydrated && previous) {
			if (previous.state !== 'working' && state === 'working') {
				reactMember(name, 'awake', member.currentActivity || '开始执行', 'accent', 2400);
			} else if (previous.state === 'working' && state !== 'working') {
				if (member.lastStopReason === 'error') reactMember(name, 'oops', '执行异常', 'warn', 4500);
				else if (member.lastStopReason === 'max_turns') reactMember(name, 'oops', '达到轮次上限', 'warn', 4500);
				else reactMember(name, 'talking', '本轮完成', 'accent', 2600);
			}
		} else if (hydrated && !previous && member.role === 'worker') {
			reactMember(name, 'spawned', '已加入 Swarm', 'violet', 3000);
		}
	}
	$('size').textContent = String($('members').childElementCount);
	const archived = $('departed').childElementCount;
	$('archive').hidden = !archived;
	$('archived').textContent = '已终止 · ' + archived;
	if (changed) mentionRegex = buildMentionRegex();
}

function updatePools(pools) {
	const panel = $('pools-panel');
	panel.hidden = !pools || pools.length === 0;
	if (panel.hidden) return;
	$('pools-count').textContent = String(pools.length);
	const list = $('pools');
	list.replaceChildren();
	for (const pool of pools) {
		const card = element('div', 'pool-item');
		const activeCount = Object.keys(pool.inFlight || {}).length;
		const pct = pool.totalTasks > 0 ? Math.round((pool.completed.length / pool.totalTasks) * 100) : 0;
		const head = element('div', 'row');
		head.append(element('strong', '', pool.baseName), element('span', 'count', pool.completed.length + '/' + pool.totalTasks));
		const bar = element('div', 'pool-bar');
		const fill = element('div', 'pool-fill');
		fill.style.width = pct + '%';
		bar.append(fill);
		const parts = ['并发 ' + pool.concurrency, activeCount + ' 执行中', pool.pending.length + ' 排队中'];
		if (pool.failed.length > 0) parts.push(pool.failed.length + ' 失败');
		card.append(head, bar, element('div', 'pool-meta', parts.join(' · ')));
		list.append(card);
	}
}

function updateAgentCards(members) {
	const workers = members.filter(m => m.role === 'worker' && m.state !== 'killed');
	const workingCount = workers.filter(m => m.state === 'working').length;
	$('agents-badge').textContent = workingCount > 0 ? workingCount + ' 执行中' : String(workers.length);
	const grid = $('agents-grid');
	const visible = onlyWorking ? workers.filter(m => m.state === 'working') : workers;
	const visibleNames = new Set(visible.map(w => w.name));

	for (const [name, card] of agentCards) {
		if (!visibleNames.has(name)) {
			card.root.remove();
			agentCards.delete(name);
		}
	}

	for (const worker of visible) {
		let card = agentCards.get(worker.name);
		if (!card) {
			const look = roster.get(worker.name)?.look ?? 0;
			const root = element('div', 'agent-card');
			const head = element('div', 'agent-card-head');
			const faceEl = face(look);
			const titleBox = element('div', 'agent-card-title');
			const topLine = element('div', 'row');
			const nameEl = element('strong', '', '@' + worker.name);
			const stateEl = element('span', 'state');
			topLine.append(nameEl, stateEl);
			const metaEl = element('div', 'agent-card-meta');
			titleBox.append(topLine, metaEl);
			head.append(faceEl, titleBox);

			const activityBox = element('div', 'activity-box');
			const dot = element('span', 'pulse-dot');
			const activityText = element('span', '');
			activityBox.append(dot, activityText);

			const briefEl = element('p', 'agent-brief');
			const mini = element('div', 'mini-timeline');

			const foot = element('div', 'agent-card-foot');
			const usageEl = element('span', 'mono');
			const spacer = element('span', '');
			spacer.style.marginLeft = 'auto';
			const inspectBtn = element('button', 'card-btn primary', '完整轨迹');
			inspectBtn.type = 'button';
			inspectBtn.onclick = () => openInspector(worker.name);
			const mentionBtn = element('button', 'card-btn', '@ 提及');
			mentionBtn.type = 'button';
			mentionBtn.onclick = () => insertMention(worker.name);
			const postsBtn = element('button', 'card-btn', '白板帖子');
			postsBtn.type = 'button';
			postsBtn.onclick = () => {
				authorFilter.value = worker.name;
				setTab('board');
				filterEntries();
			};
			const stopBtn = element('button', 'card-btn danger', '停止');
			stopBtn.type = 'button';
			stopBtn.onclick = () => stopWorkerAction(worker.name, stopBtn);
			foot.append(usageEl, spacer, stopBtn, mentionBtn, postsBtn, inspectBtn);

			root.append(head, activityBox, briefEl, mini, foot);
			grid.append(root);
			card = { root, stateEl, metaEl, activityBox, dot, activityText, briefEl, mini, usageEl, stopBtn };
			agentCards.set(worker.name, card);
		}
		const mode = displayState(worker);
		card.root.dataset.state = mode;
		card.stateEl.textContent = stateLabels[mode] || mode;
		const metaParts = [formatModel(worker), worker.workspace];
		if (worker.gitBranch) metaParts.push(worker.gitBranch);
		if (worker.currentTask) metaParts.push('任务 #' + worker.currentTask.index);
		card.metaEl.textContent = metaParts.filter(Boolean).join(' · ');
		card.metaEl.title = worker.cwd || card.metaEl.textContent;

		if (worker.state === 'working') {
			card.activityBox.dataset.tone = 'working';
			card.dot.hidden = false;
			const taskPrefix = worker.currentTask ? '[#' + worker.currentTask.index + '] ' : '';
			card.activityText.textContent = taskPrefix + (worker.currentActivity || '执行中…');
		} else if (worker.lastError) {
			card.activityBox.dataset.tone = 'error';
			card.dot.hidden = true;
			card.activityText.textContent = '异常：' + worker.lastError;
		} else if (worker.lastStopReason === 'max_turns') {
			card.activityBox.dataset.tone = 'warn';
			card.dot.hidden = true;
			const maxT = worker.maxTurnsPerWakeup || 25;
			card.activityText.textContent = '已达单次轮次上限 (' + (worker.lastWakeupTurns ?? maxT) + '/' + maxT + ') · 可 @' + worker.name + ' 继续';
		} else {
			card.activityBox.dataset.tone = '';
			card.dot.hidden = true;
			card.activityText.textContent = worker.lastOutput
				? '最近输出：' + worker.lastOutput.replace(/\s+/g, ' ').trim().slice(0, 140)
				: '待命中 · @' + worker.name + ' 可唤醒';
		}

		card.briefEl.textContent = worker.brief || '';
		card.briefEl.title = worker.brief || '';
		card.briefEl.hidden = !worker.brief;

		const recent = worker.recentTranscript || [];
		card.mini.hidden = recent.length === 0;
		if (recent.length > 0) renderTranscriptMini(card.mini, recent);

		const tok = (worker.usage?.input || 0) + (worker.usage?.output || 0);
		const uParts = [(worker.usage?.turns || 0) + ' 轮', formatTokens(tok) + ' tok', formatCost(worker.usage?.cost)];
		card.usageEl.textContent = uParts.filter(Boolean).join(' · ');
		card.stopBtn.hidden = worker.state !== 'working';
	}

	$('agents-empty').hidden = visible.length > 0;
	$('agents-empty').textContent = !currentSwarm
		? '尚无活跃 Swarm。回到 Pi 对话用 /swarm <任务> 或 swarm 工具启动并行 Agent。'
		: onlyWorking
			? '当前没有正在执行的 Worker。'
			: '尚无活跃 Worker。回到 Pi 对话用 swarm 工具添加 Worker。';
}
async function stopWorkerAction(name, btn) {
	if (btn) btn.disabled = true;
	try {
		const res = await fetch('stop', {
			method: 'POST', headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ name }), signal: AbortSignal.timeout(10000)
		});
		if (!res.ok && res.status !== 409) throw new Error('HTTP ' + res.status);
		schedulePoll(0);
	} catch (err) {
		$('error').textContent = '停止 @' + name + ' 失败：' + err.message;
		$('error').hidden = false;
	} finally {
		if (btn) btn.disabled = false;
	}
}

async function killWorkerAction(name, btn) {
	if (!confirm('确认永久终止 @' + name + '？其隔离工作区会被清理，且无法恢复。')) return;
	if (btn) btn.disabled = true;
	try {
		const sendKill = (force) => fetch('kill', {
			method: 'POST', headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ name, force }), signal: AbortSignal.timeout(15000)
		});
		let res = await sendKill(false);
		if (res.status === 409) {
			let msg = '无法终止该 Worker。';
			try {
				const body = await res.json();
				if (body?.error) msg = body.error;
			} catch {}
			if (confirm(msg + '\n\n是否强制终止并丢弃未合并更改？')) {
				res = await sendKill(true);
			} else {
				return;
			}
		}
		if (!res.ok) {
			let msg = 'HTTP ' + res.status;
			try {
				const body = await res.json();
				if (body?.error) msg = body.error;
			} catch {}
			throw new Error(msg);
		}
		schedulePoll(0);
	} catch (err) {
		$('error').textContent = '终止 @' + name + ' 失败：' + err.message;
		$('error').hidden = false;
	} finally {
		if (btn) btn.disabled = false;
	}
}

let inspectorRenderedKey = '';
function renderInspector(swarm, inspected) {
	const body = $('inspector-body');
	const empty = $('inspector-empty');
	if (!swarm || !inspectedName) {
		body.hidden = true;
		empty.hidden = false;
		return;
	}
	const member = swarm.members.find(m => m.name === inspectedName);
	if (!member) {
		body.hidden = true;
		empty.hidden = false;
		return;
	}
	body.hidden = false;
	empty.hidden = true;
	const transcript = (inspected && inspected.name === member.name)
		? inspected.transcript
		: (member.recentTranscript || []);
	const lastTx = transcript.length ? transcript[transcript.length - 1] : null;
	const nextKey = [
		member.name, member.state, member.currentActivity || '', member.lastStopReason || '',
		member.lastError || '', member.lastOutput || '', member.usage?.turns || 0,
		member.usage?.input || 0, member.usage?.output || 0, member.currentTask?.index || 0,
		transcript.length, lastTx?.timestamp || 0, lastTx?.summary || ''
	].join('|');
	if (nextKey === inspectorRenderedKey) return;
	inspectorRenderedKey = nextKey;

	const scrollEl = $('inspector-scroll');
	const follow = scrollEl.scrollHeight - scrollEl.scrollTop - scrollEl.clientHeight < 48;
	const prevTop = scrollEl.scrollTop;

	body.replaceChildren();
	const mode = displayState(member);
	const head = element('div', 'inspector-head');
	head.dataset.state = mode;
	const look = roster.get(member.name)?.look ?? 0;
	const titleWrap = element('div', '');
	const nameRow = element('div', 'row');
	nameRow.append(element('h2', '', '@' + member.name), element('span', 'state', stateLabels[mode] || mode));
	const actLine = element('small', 'mono', member.currentActivity || activitySummary(member));
	titleWrap.append(nameRow, actLine);

	const actions = element('div', 'row');
	actions.style.marginLeft = 'auto';
	actions.style.flexWrap = 'wrap';
	if (member.state !== 'killed') {
		const atBtn = element('button', 'card-btn primary', '@' + member.name);
		atBtn.type = 'button';
		atBtn.onclick = () => insertMention(member.name);
		actions.append(atBtn);
	}
	const postsBtn = element('button', 'card-btn', '只看发帖');
	postsBtn.type = 'button';
	postsBtn.onclick = () => {
		authorFilter.value = member.name;
		setTab('board');
		filterEntries();
	};
	actions.append(postsBtn);
	if (member.state === 'working') {
		const stopBtn = element('button', 'card-btn danger', '停止运行');
		stopBtn.type = 'button';
		stopBtn.onclick = () => stopWorkerAction(member.name, stopBtn);
		actions.append(stopBtn);
	}
	if (member.role === 'worker' && member.state !== 'killed') {
		const killBtn = element('button', 'card-btn danger', '终止 Worker');
		killBtn.type = 'button';
		killBtn.onclick = () => killWorkerAction(member.name, killBtn);
		actions.append(killBtn);
	}
	head.append(face(look), titleWrap, actions);
	body.append(head);

	const facts = element('div', 'inspector-facts');
	const addFact = (label, value) => {
		if (!value) return;
		const cell = element('div', 'fact-cell');
		cell.append(element('small', '', label), element('span', '', value));
		facts.append(cell);
	};
	addFact('模型', formatModel(member));
	addFact('工作区', member.workspace + (member.gitBranch ? ' (' + member.gitBranch + ')' : ''));
	addFact('目录', member.cwd);
	const totalTok = (member.usage?.input || 0) + (member.usage?.output || 0);
	const wakeupText = member.lastWakeupTurns !== undefined
		? ' (最近 ' + member.lastWakeupTurns + '/' + (member.maxTurnsPerWakeup || 25) + ')'
		: '';
	addFact('用量', (member.usage?.turns || 0) + ' 轮' + wakeupText + ' · ' + formatTokens(totalTok) + ' tok' + (formatCost(member.usage?.cost) ? ' · ' + formatCost(member.usage?.cost) : ''));
	if (member.lastStopReason) addFact('最近停止原因', stopReasonLabels[member.lastStopReason] || member.lastStopReason);
	if (member.addedBy) addFact('创建者', '@' + member.addedBy);
	if (member.currentTask) addFact('当前任务', '#' + member.currentTask.index + ' — ' + member.currentTask.task);
	body.append(facts);

	if (member.state === 'working' && member.currentActivity) {
		const liveBanner = element('div', 'activity-box');
		liveBanner.dataset.tone = 'working';
		liveBanner.style.marginBottom = '14px';
		liveBanner.append(element('span', 'pulse-dot'), element('span', '', '当前正在执行：' + member.currentActivity));
		body.append(liveBanner);
	} else if (member.lastError) {
		const errBanner = element('div', 'activity-box');
		errBanner.dataset.tone = 'error';
		errBanner.style.marginBottom = '14px';
		errBanner.append(element('span', '', '最近异常：' + member.lastError));
		body.append(errBanner);
	}

	if (member.brief) {
		const briefSec = element('section', 'inspector-section');
		briefSec.append(element('h3', '', '任务说明 (Brief)'));
		const briefMd = element('div', 'inspector-brief md');
		markdown(briefMd, member.brief);
		briefSec.append(briefMd);
		body.append(briefSec);
	}

	const txSec = element('section', 'inspector-section');
	txSec.append(element('h3', '', '实时执行轨迹（最近 ' + transcript.length + ' 条）'));
	const stream = element('div', 'inspector-stream');
	if (transcript.length === 0) {
		stream.append(element('small', '', '暂无执行轨迹记录。'));
	} else {
		for (const item of transcript) {
			const row = element('div', 'inspector-item');
			row.dataset.kind = item.kind;
			const meta = element('div', 'row');
			const badge = element('span', 'tx-kind', kindLabels[item.kind] || item.kind);
			badge.dataset.kind = item.kind;
			meta.append(badge, element('time', '', clock.format(item.timestamp)));
			const content = element('div', item.kind === 'text' ? 'tx-summary prose' : 'tx-summary', item.summary);
			row.append(meta, content);
			stream.append(row);
		}
	}
	txSec.append(stream);
	body.append(txSec);

	if (follow) scrollEl.scrollTop = scrollEl.scrollHeight;
	else scrollEl.scrollTop = prevTop;
}
function handlePostReactions(post) {
	if (!hydrated) return;
	if (roster.has(post.author)) {
		const msg = post.kind === 'brief' ? '发布了任务分配' :
			post.mentions?.length ? '发给 ' + post.mentions.map(m => '@' + m).join(' ') : '更新了白板';
		reactMember(post.author, 'talking', msg, '', 2800);
	}
	if (post.mentions?.length) {
		for (const target of post.mentions) {
			if (roster.has(target)) {
				reactMember(target, 'pinged', '@' + post.author + ' 提及 #' + post.seq, 'accent', 3200);
			}
		}
	}
}

function appendPost(post) {
	const { seq, author, kind, body, timestamp, mentions } = post;
	const isHuman = author === 'user';
	const cls = isHuman ? 'human' : kind === 'system' ? 'system' : kind === 'brief' ? 'brief-entry' : '';
	const row = element('article', cls);
	const authorInfo = roster.get(author);
	const icon = authorInfo ? face(authorInfo.look) : element('span', 'initial', (author[0] || '?').toUpperCase());
	if (authorInfo && authorInfo.member?.role === 'worker') {
		icon.removeAttribute('aria-hidden');
		icon.setAttribute('aria-label', '查看 @' + author + ' 轨迹');
		icon.setAttribute('role', 'button');
		icon.tabIndex = 0;
		icon.onclick = () => openInspector(author);
		icon.onkeydown = event => {
			if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); openInspector(author); }
		};
	}
	const bodyEl = element('div', '');
	const heading = element('div', 'row');
	const date = new Date(timestamp);
	const timeEl = element('time', '', clock.format(date));
	timeEl.dateTime = date.toISOString();
	timeEl.title = date.toLocaleString('zh-CN');
	heading.append(element('strong', '', '@' + author), timeEl);
	if (kind === 'brief') heading.append(element('span', 'kind-tag brief', '任务分配'));
	else if (kind === 'system') heading.append(element('span', 'kind-tag', '系统'));
	if (mentions && mentions.length > 0) {
		heading.append(element('span', 'kind-tag mentions', '→ ' + mentions.map(m => '@' + m).join(' ')));
	}
	heading.append(element('span', 'count', '#' + seq));
	bodyEl.append(heading);
	const md = element('div', 'md');
	markdown(md, body);
	bodyEl.append(md);
	row.append(icon, bodyEl);
	row.dataset.author = author;
	row.dataset.system = String(kind === 'system');
	row.dataset.search = (heading.textContent + ' ' + body).toLowerCase();
	applyFilter(row);
	log.append(row);
	lastSeq = seq;
	handlePostReactions(post);
}

function applyFilter(row) {
	const showSystem = $('noise').getAttribute('aria-pressed') === 'true';
	row.hidden = (!query && !authorFilter.value && !showSystem && row.dataset.system === 'true')
		|| (authorFilter.value !== '' && row.dataset.author !== authorFilter.value)
		|| (query !== '' && !row.dataset.search.includes(query));
	if (row.hidden) return;
	if (single && lastMatch) lastMatch.hidden = true;
	else matches++;
	lastMatch = row;
}

function filterEntries() {
	query = $('search').value.trim().toLowerCase();
	matches = 0;
	lastMatch = undefined;
	for (const row of log.querySelectorAll('article')) applyFilter(row);
	updateCount();
	if (single) log.scrollTop = 0;
	else toBottom();
}

function updateCount() {
	$('empty').hidden = matches > 0;
	$('empty').textContent = query || authorFilter.value ? '没有匹配的白板记录' : '共享白板上还没有消息';
}

function atBottom() {
	return log.scrollHeight - log.scrollTop - log.clientHeight < 40;
}

function toBottom() {
	log.scrollTop = log.scrollHeight;
	$('latest').hidden = true;
}

function resetSwarmUi() {
	lastSeq = 0;
	matches = 0;
	lastMatch = undefined;
	hydrated = false;
	inspectedName = null;
	inspectorRenderedKey = '';
	$('inspector-badge').hidden = true;
	for (const row of log.querySelectorAll('article')) row.remove();
	for (const item of roster.values()) {
		item.wrap.remove();
		if (item.authorOption && item.authorOption.value !== 'coordinator') item.authorOption.remove();
		item.inspectOption?.remove();
	}
	roster.clear();
	for (const card of agentCards.values()) card.root.remove();
	agentCards.clear();
	$('pools-panel').hidden = true;
	mentionRegex = buildMentionRegex();
}

function updateHeaderAndHero(swarm, offline) {
	if (offline) {
		document.body.classList.remove('resting');
		$('status').dataset.status = 'offline';
		$('status').textContent = '连接中断，正在重试';
		$('stop-all').hidden = true;
		text.disabled = true;
		$('hint').hidden = true;
		text.placeholder = '连接中断…';
		updateSend();
		return;
	}
	if (!swarm) {
		document.body.classList.remove('resting');
		$('status').dataset.status = 'idle';
		$('status').textContent = '等待 Swarm 启动';
		$('usage').hidden = true;
		$('stop-all').hidden = true;
		$('swarm-title').textContent = '尚无活跃 Swarm';
		$('swarm-meta').textContent = '在 Pi 中使用 /swarm <任务> 或 swarm 工具启动';
		$('swarm-counts').replaceChildren();
		$('rest').hidden = true;
		$('board-badge').textContent = '0';
		text.disabled = true;
		$('hint').hidden = true;
		text.placeholder = '尚无活跃 Swarm';
		updateSend();
		return;
	}

	const working = swarm.counts.working;
	const waiting = swarm.counts.waiting;
	const stopped = swarm.counts.stopped;
	const liveWorkers = working + waiting + stopped;
	const resting = liveWorkers > 0 && working === 0;
	document.body.classList.toggle('resting', resting);
	$('rest').hidden = !resting;

	$('swarm-title').textContent = swarm.title || swarm.id;
	$('swarm-meta').textContent = [swarm.id, swarm.repoRoot || swarm.baseCwd].filter(Boolean).join(' · ');
	const chips = [];
	if (working > 0) chips.push(working + ' 执行中');
	if (waiting > 0) chips.push(waiting + ' 待命');
	if (stopped > 0) chips.push(stopped + ' 已停止');
	if (swarm.counts.killed > 0) chips.push(swarm.counts.killed + ' 已终止');
	$('swarm-counts').replaceChildren(...chips.map(c => element('span', 'stat-chip', c)));

	$('status').dataset.status = working > 0 ? 'working' : resting ? 'waiting' : 'idle';
	$('status').textContent = working > 0
		? '运行中 · ' + working + ' 个执行中'
		: resting ? '全员待命' : (swarm.active ? '已就绪' : '已结束');
	$('stop-all').hidden = working === 0;
	$('board-badge').textContent = String(swarm.postCount || 0);

	const totalTok = (swarm.totalUsage?.input || 0) + (swarm.totalUsage?.output || 0);
	if (totalTok > 0 || (swarm.totalUsage?.turns || 0) > 0) {
		const cost = formatCost(swarm.totalUsage.cost);
		$('usage').textContent = (swarm.totalUsage.turns || 0) + ' 轮 · ' + formatTokens(totalTok) + ' tok' + (cost ? ' · ' + cost : '');
		$('usage').title = '输入 ' + formatTokens(swarm.totalUsage.input) + ' / 输出 ' + formatTokens(swarm.totalUsage.output);
		$('usage').hidden = false;
	} else {
		$('usage').hidden = true;
	}

	text.disabled = false;
	$('hint').hidden = false;
	text.placeholder = '输入消息发送到共享白板，使用 @worker 或 @all 唤醒 Agent…';
	updateSend();
}

function updateSend() {
	const value = text.value.trim();
	const tags = [...value.matchAll(/(?:^|[\s([{"',;:])@([a-z0-9][a-z0-9_-]{0,23})(?![a-z0-9_@.-])/gi)].map(m => m[1].toLowerCase());
	const hasAll = tags.includes('all');
	const targets = hasAll ? ['all'] : tags.filter((v, i, arr) => roster.has(v) && arr.indexOf(v) === i);
	const hint = $('hint-text');
	if (hasAll) {
		hint.textContent = (steerMode ? '插队提醒' : '将唤醒') + '全部活跃 Agent (@all)';
	} else if (targets.length > 0) {
		hint.textContent = (steerMode ? '插队提醒 ' : '将唤醒 ') + targets.map(t => '@' + t).join(' ');
	} else if (value) {
		hint.textContent = '仅记录到白板（加 @worker 或 @all 可唤醒对应 Agent）';
	} else {
		hint.textContent = '@worker 或 @all 可唤醒或跟进对应 Agent';
	}
	$('send').disabled = text.disabled || sending || !value;
}

function schedulePoll(delayMs) {
	clearTimeout(pollTimer);
	pollTimer = setTimeout(poll, delayMs);
}

async function poll() {
	if (pollInFlight) { pollQueued = true; return; }
	pollInFlight = true;
	let more = false;
	try {
		const params = new URLSearchParams({ after: String(lastSeq) });
		if (activeTab === 'inspector' && inspectedName) params.set('inspect', inspectedName);
		const response = await fetch('state?' + params.toString(), { cache: 'no-store', signal: AbortSignal.timeout(15000) });
		if (!response.ok) throw new Error(response.statusText);
		const { swarm, latest, posts, inspected } = await response.json();
		const nextId = swarm ? swarm.id : null;
		if (nextId !== currentSwarmId) {
			const hadPriorSeq = lastSeq > 0;
			resetSwarmUi();
			currentSwarmId = nextId;
			if (nextId !== null && hadPriorSeq) {
				more = true;
				return;
			}
		}
		currentSwarm = swarm;
		const follow = atBottom();
		updateHeaderAndHero(swarm, false);
		if (swarm) {
			updateRoster(swarm.members);
			updatePools(swarm.taskPools);
			updateAgentCards(swarm.members);
			renderInspector(swarm, inspected);
			const previous = lastMatch;
			for (const post of posts) appendPost(post);
			if (!hydrated && lastSeq >= latest) hydrated = true;
			updateCount();
			if (activeTab === 'board') {
				if (single) { if (previous !== lastMatch) log.scrollTop = 0; }
				else if (follow) toBottom();
			}
			more = posts.length > 0 && lastSeq < latest;
		} else {
			updateAgentCards([]);
			renderInspector(null, null);
			updateCount();
		}
	} catch {
		updateHeaderAndHero(null, true);
	} finally {
		pollInFlight = false;
		const next = more || pollQueued ? 0 : (sseConnected ? 4500 : 1500);
		pollQueued = false;
		schedulePoll(next);
	}
}

for (const tabBtn of document.querySelectorAll('.tab')) {
	tabBtn.onclick = () => setTab(tabBtn.dataset.tab);
}
$('compose-rest').onclick = () => text.focus();
$('only-working').onclick = () => {
	onlyWorking = !onlyWorking;
	$('only-working').setAttribute('aria-pressed', String(onlyWorking));
	if (currentSwarm) updateAgentCards(currentSwarm.members);
};
inspectSelect.onchange = () => {
	if (inspectSelect.value) openInspector(inspectSelect.value);
};
new ResizeObserver(() => {
	if (activeTab === 'board' && !single && ($('latest').hidden || atBottom())) toBottom();
}).observe(log);
log.onscroll = () => { $('latest').hidden = single || atBottom(); };
$('latest').onclick = toBottom;
$('noise').onclick = () => {
	$('noise').setAttribute('aria-pressed', String($('noise').getAttribute('aria-pressed') !== 'true'));
	filterEntries();
};
$('search').oninput = filterEntries;
authorFilter.onchange = filterEntries;
$('recent').onclick = () => {
	single = !single;
	$('recent').setAttribute('aria-pressed', String(single));
	$('latest').hidden = true;
	filterEntries();
};
$('focus').onclick = () => {
	const reading = document.body.classList.toggle('reading');
	$('focus').setAttribute('aria-pressed', String(reading));
	$('focus').title = reading ? '退出专注模式 (Esc)' : '专注模式';
};
document.addEventListener('keydown', event => {
	if (event.key === 'Escape' && document.body.classList.contains('reading')) $('focus').click();
});
$('steer').onclick = () => {
	steerMode = !steerMode;
	$('steer').setAttribute('aria-pressed', String(steerMode));
	updateSend();
};

const stopAllBtn = $('stop-all');
stopAllBtn.onclick = async () => {
	if (stopAllBtn.dataset.confirm !== 'true') {
		stopAllBtn.dataset.confirm = 'true';
		stopAllBtn.textContent = '确认停止全部？';
		clearTimeout(stopConfirmTimer);
		stopConfirmTimer = setTimeout(() => {
			delete stopAllBtn.dataset.confirm;
			stopAllBtn.textContent = '停止运行中';
		}, 3500);
		return;
	}
	clearTimeout(stopConfirmTimer);
	stopAllBtn.disabled = true;
	stopAllBtn.textContent = '正在停止…';
	try {
		const res = await fetch('stop', {
			method: 'POST', headers: { 'Content-Type': 'application/json' },
			body: '{}', signal: AbortSignal.timeout(10000)
		});
		if (!res.ok && res.status !== 409) throw new Error('HTTP ' + res.status);
		schedulePoll(0);
	} catch (err) {
		$('error').textContent = '停止失败：' + err.message;
		$('error').hidden = false;
	} finally {
		delete stopAllBtn.dataset.confirm;
		stopAllBtn.disabled = false;
		stopAllBtn.textContent = '停止运行中';
	}
};

text.oninput = updateSend;
text.onkeydown = event => {
	if (event.key === 'Enter' && !event.shiftKey && !event.isComposing && event.keyCode !== 229) {
		event.preventDefault();
		$('form').requestSubmit();
	}
};
$('form').onsubmit = async event => {
	event.preventDefault();
	if ($('send').disabled) return;
	sending = true;
	text.readOnly = true;
	updateSend();
	$('error').hidden = true;
	try {
		const response = await fetch('message', {
			method: 'POST', headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ text: text.value.trim(), steer: steerMode }),
			signal: AbortSignal.timeout(15000)
		});
		if (!response.ok) throw new Error('HTTP ' + response.status);
		text.value = '';
		steerMode = false;
		$('steer').setAttribute('aria-pressed', 'false');
		schedulePoll(0);
	} catch (error) {
		$('error').textContent = '发送失败：' + error.message;
		$('error').hidden = false;
	} finally {
		sending = false;
		text.readOnly = false;
		updateSend();
		text.focus();
	}
};

if (typeof EventSource === 'function') {
	const events = new EventSource('events');
	events.addEventListener('open', () => { sseConnected = true; });
	events.addEventListener('update', () => { schedulePoll(120); });
	events.addEventListener('error', () => { sseConnected = false; });
}

poll();
</script>
</body>
</html>`;
}
