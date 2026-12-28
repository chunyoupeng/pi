import { readFileSync } from "node:fs";
import { join } from "node:path";
import { getExportTemplateDir } from "../../config.ts";
import { messageLimit } from "./team.ts";

// Use the same offline scripts as HTML export, including in standalone binaries.
export function teamPage(): string {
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
<title>团队观测台 · pi</title>
<style>
:root {
	color-scheme: light;
	--paper: #f3f5f8; --surface: #fff; --soft: #f5f7fa; --line: #e4e8ee;
	--ink: #192330; --muted: #647184; --accent: #076f68; --tint: #e4f5f1;
	--violet: #7756a5; --error: #b53635; --shadow: 0 6px 28px #1e394508, 0 1px 3px #1e394505;
	--pad: clamp(18px, 2.5vw, 38px);
	--mono: ui-monospace, 'SFMono-Regular', Consolas, monospace;
	font: 15px/1.6 -apple-system, BlinkMacSystemFont, 'PingFang SC', 'Microsoft YaHei', sans-serif;
	background: var(--paper); color: var(--ink);
}
@media (prefers-color-scheme: dark) {
	:root {
		color-scheme: dark;
		--paper: #101419; --surface: #181e25; --soft: #212933; --line: #2c3641;
		--ink: #e2e9ee; --muted: #9daebf; --accent: #76dfce; --tint: #193c3b;
		--violet: #c7aff5; --error: #ff9994;
	}
}
* { box-sizing: border-box; scrollbar-width: thin; scrollbar-color: var(--line) transparent }
body {
	margin: auto; max-width: 1440px; height: 100vh; height: 100dvh;
	padding: 0 var(--pad) var(--pad); display: grid; grid-template-rows: auto minmax(0, 1fr);
}
button, input, select, textarea { font: inherit; color: inherit; background: none; border: 0; padding: 0; min-width: 0 }
button, select, summary { cursor: pointer }
button:disabled { cursor: default; opacity: .45 }
:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px }
[hidden] { display: none !important }
h1, h2, p, dl { margin: 0 }
h1, h2 { font-size: 17px; letter-spacing: .02em }
small, dt, summary { font-size: 13px; color: var(--muted) }
time, .count { font: 12px var(--mono); color: var(--muted) }
.row { display: flex; align-items: center; gap: 10px }
header { height: 76px; justify-content: space-between }
.brand { font: bold 30px/1 Georgia, serif; letter-spacing: -.07em }
.brand::after { content: '.'; color: var(--accent) }
header h1 { border-left: 1px solid var(--line); padding-left: 16px; margin-left: 6px; font-size: 15px }
#status, .state { font-size: 12px; font-weight: 500; color: var(--muted); white-space: nowrap }
#status, .heading .count, .pill { padding: 4px 10px; border-radius: 20px; background: var(--soft) }
.header-right { gap: 8px; flex-wrap: wrap; justify-content: flex-end }
#usage { font: 12px var(--mono); color: var(--muted); white-space: nowrap }
#stop {
	font-size: 12px; font-weight: 600; color: var(--muted); padding: 4px 11px; border-radius: 20px;
	border: 1px solid var(--line); background: var(--surface); transition: background .15s, color .15s, border-color .15s;
}
#stop:hover { color: var(--error); border-color: var(--error); background: color-mix(in srgb, var(--error) 8%, transparent) }
#stop[data-confirm=true] { color: #fff; background: var(--error); border-color: var(--error) }
#status::before, .state::before {
	content: ''; display: inline-block; width: 6px; height: 6px; margin: 0 7px 2px 0;
	background: currentColor; border-radius: 50%;
}
#status[data-status=active] { color: var(--accent); background: var(--tint); padding: 5px 13px }
[data-state=running] .state { color: var(--accent) }
#status[data-status=offline], #error { color: var(--error) }
[data-state=sleeping] .state, [data-state=resting] .state { color: var(--violet) }
[data-state=stalled] .state { color: var(--error) }
[data-state=stalled] .face { outline: 2px solid var(--error); outline-offset: 2px }
.member[data-state=stalled] .face::before { transform: rotate(-12deg) }
body.resting #status { color: var(--violet); background: color-mix(in srgb, var(--violet) 10%, var(--surface)) }
main { display: grid; grid-template-columns: clamp(270px, 24vw, 330px) minmax(0, 1fr); gap: 22px }
aside { display: flex; flex-direction: column; gap: 18px; min-height: 0 }
.mission, .panel, .board, dialog {
	background: var(--surface); border: 1px solid var(--line); border-radius: 20px; box-shadow: var(--shadow);
}
.mission {
	position: relative; overflow: hidden; padding: 24px; flex: none; color: #fff; border: 0;
	background: radial-gradient(ellipse at top right, #2a726e, transparent 78%), #162e38;
}
.mission .night, .resting .mission .orbit { display: none }
.resting .mission { background: radial-gradient(ellipse at 92% 8%, #514c80, transparent 78%), #202a46 }
.resting .mission .night { display: block; width: 108px; right: 4px; top: 0; opacity: 1 }
.resting .label { color: #e0d9ff }
#rest { display: flex; align-items: center; gap: 6px; margin-top: 14px; border-top: 1px solid #ffffff28; padding-top: 10px; color: #e6e1ff; font-size: 12px }
#rest button { flex: none; margin-left: auto; font-weight: 600; color: white }
#rest button:hover { text-decoration: underline }
.label { font-size: 12px; font-weight: 600; letter-spacing: .14em; color: #a6eade; margin-bottom: 16px }
.mission svg { position: absolute; top: -15px; right: -18px; width: 140px; color: #b1eeda; opacity: .7 }
#goal { font-size: 18px; font-weight: 550; line-height: 1.55; max-height: 24dvh; overflow: auto; position: relative }
#goal :is(h1,h2,h3,h4,h5,h6) { font-size: inherit }
#goal :is(a,mark) { color: #a6eade }
#goal :is(mark,:not(pre)>code,th,blockquote) { background: #ffffff16; color: inherit }
.panel { padding: 20px 12px 12px; overflow: auto; flex: 1 }
.panel .heading { margin: 0 10px 14px }
.heading .count { font-size: 12px; padding: 3px 8px }
.member-wrap { position: relative; display: flex; align-items: center; gap: 2px }
.member {
	position: relative; flex: 1; min-width: 0; padding: 13px 10px; text-align: left; gap: 11px; border-radius: 12px;
	transition: background .18s, box-shadow .18s, transform .18s;
}
.member:hover, .member:focus-visible, .icon:hover { background: var(--soft) }
.member.spotlight { background: var(--tint); box-shadow: 0 0 0 2px color-mix(in srgb, var(--accent) 45%, transparent) }
.member span { min-width: 0 }
.member strong, .member small { display: block; white-space: nowrap; text-overflow: ellipsis; overflow: hidden }
.member small { font: 12px/1.5 var(--mono); margin-top: 2px }
.member .face { font-size: 13px }
.member .state { margin-left: auto; flex: none }
.quick-at {
	opacity: 0; flex: none; font: 600 12px var(--mono); color: var(--accent); background: var(--tint);
	width: 26px; height: 26px; border-radius: 8px; display: grid; place-items: center;
	transition: opacity .15s, transform .15s, background .15s;
}
.member-wrap:hover .quick-at, .member-wrap:focus-within .quick-at, .quick-at:focus-visible { opacity: 1 }
.quick-at:hover { transform: scale(1.1); background: var(--accent); color: var(--surface) }
.bubble {
	position: absolute; left: 46px; top: -8px; z-index: 4; pointer-events: none;
	max-width: calc(100% - 56px); padding: 3px 9px; border-radius: 12px 12px 12px 3px;
	font-size: 11.5px; font-weight: 600; line-height: 1.45; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
	color: var(--surface); background: var(--ink); box-shadow: 0 4px 12px #10182424;
	opacity: 0; transform: translateY(6px) scale(.86); transition: opacity .2s, transform .24s cubic-bezier(.22,1.4,.36,1);
}
.bubble.show { opacity: 1; transform: translateY(0) scale(1) }
.bubble[data-tone=accent] { background: var(--accent); color: #fff }
.bubble[data-tone=warn] { background: var(--error); color: #fff }
.bubble[data-tone=violet] { background: var(--violet); color: #fff }
.claims-panel { flex: none; padding: 14px 14px 12px; max-height: 24dvh; overflow: auto }
.claims-panel .heading { margin: 0 2px 10px }
#claims { display: flex; flex-direction: column; gap: 6px }
.claim-item {
	display: flex; align-items: baseline; gap: 8px; padding: 6px 9px; border-radius: 10px;
	background: var(--soft); font-size: 12.5px; text-align: left; width: 100%;
	transition: background .15s;
}
.claim-item:hover { background: var(--tint) }
.claim-item code { font: 12px var(--mono); color: var(--ink); font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap }
.claim-owner { margin-left: auto; font-size: 11.5px; color: var(--accent); font-weight: 600; flex: none }
[data-state=killed] { filter: grayscale(1); color: var(--muted) }
#archive { border-top: 1px solid var(--line); margin-top: 14px; padding-top: 14px }
summary { padding: 4px 10px }
/* The same little face identifies a member in both the roster and the log. */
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
:is([data-state=sleeping],[data-state=resting]) .face::before {
	left: 23%; top: 47%; width: 22%; height: 10%; background: transparent; border-radius: 0 0 1em 1em;
	box-shadow: 0 .12em currentColor, .9em .12em var(--tint), .9em .24em currentColor;
}
.doze { display: none; position: absolute; inset: 0; pointer-events: none }
:is([data-state=sleeping],[data-state=resting]) .doze { display: block }
.doze::before { content: ''; position: absolute; left: 45%; top: 72%; width: .3em; height: .22em; border-radius: 50%; background: currentColor; box-shadow: -.78em -.14em .12em .08em #cc545242, .78em -.14em .12em .08em #cc545242 }
.doze::after { content: 'z'; position: absolute; right: -.12em; top: -.5em; color: var(--violet); font: bold 1em/1 var(--mono); text-shadow: .43em -.42em var(--violet) }
.unread { position: absolute; bottom: -.28em; right: -.4em; color: var(--surface); background: var(--accent); border-radius: 12px; padding: 1px 4px; border: 2px solid var(--surface); font: bold 10px/1.2 var(--mono) }
.letter { pointer-events: none; position: fixed; z-index: 6; border: 2px solid var(--surface); border-radius: 5px; width: 22px; height: 16px; background: var(--violet); box-shadow: 0 2px 8px #19233030 }
.letter::after { content: ''; position: absolute; inset: 0; background: var(--surface); clip-path: polygon(0 0, 50% 52%, 100% 0, 100% 18%, 50% 72%, 0 18%) }
@media (prefers-reduced-motion: no-preference) {
	:is([data-state=sleeping],[data-state=resting]) .face { transform-origin: bottom; animation: breathe 3.8s ease-in-out infinite }
	.doze::after { animation: drift 3.8s ease-in-out infinite }
	.member-wrap:nth-child(even) .doze::after { animation-delay: -1.4s }
	.night .stars { animation: twinkle 4s ease-in-out infinite }
	@keyframes breathe { 50% { transform: scale(1.04,.91) rotate(-4deg) } }
	@keyframes drift { 0%,100% { opacity: 0; transform: translate(-4px,5px) scale(.7) } 30%,70% { opacity: 1 } 90%,100% { transform: translate(3px,-3px) } 90% { opacity: 0 } }
	@keyframes twinkle { 50% { opacity: .36 } }
}
@media (prefers-reduced-motion: no-preference) {
	[data-state=running] .face { animation: float 3s ease-in-out infinite }
	[data-state=running] .face::before, [data-state=idle] .face::before { animation: blink 5s infinite }
	.member-wrap:nth-child(even) .face, .member-wrap:nth-child(even) .face::before { animation-delay: -1.4s }
	.face[data-react=pinged] { animation: pingJump .65s cubic-bezier(.22,1.5,.36,1) 2, pingRing .9s ease-out 2 }
	.face[data-react=pinged]::before { animation: widen .65s ease 2 }
	.face[data-react=poked] { animation: pokeHop .45s cubic-bezier(.22,1.5,.36,1) }
	.face[data-react=talking] { animation: talkNod .42s ease-in-out 2 }
	.face[data-react=claimed] { animation: claimPop .55s cubic-bezier(.22,1.5,.36,1) }
	.face[data-react=voted-yes] { animation: happyNod .45s ease-in-out 2 }
	.face[data-react=voted-no] { animation: headShake .48s ease-in-out 2 }
	.face[data-react=spawned] { animation: spawnPop .65s cubic-bezier(.2,1.6,.35,1) }
	.face[data-react=awake] { animation: spawnPop .5s cubic-bezier(.2,1.5,.35,1) }
	.face[data-react=oops] { animation: dizzy .55s ease-in-out 2 }
	.face[data-react=celebrate] { animation: victory .55s cubic-bezier(.22,1.5,.36,1) 3 }
	@keyframes float { 50% { transform: translateY(-3px) rotate(4deg) } }
	@keyframes blink { 0%, 44%, 48%, 100% { transform: none } 46% { transform: scaleY(.1) } }
	@keyframes widen { 50% { transform: scale(1.22, 1.32) } }
	@keyframes pingJump { 0%, 100% { transform: none } 35% { transform: translateY(-7px) scale(1.1) rotate(-7deg) } 70% { transform: translateY(-2px) rotate(6deg) } }
	@keyframes pingRing { 0% { box-shadow: 0 0 0 0 color-mix(in srgb, var(--accent) 60%, transparent) } 100% { box-shadow: 0 0 0 11px transparent } }
	@keyframes pokeHop { 0%, 100% { transform: none } 45% { transform: translateY(-6px) scale(1.12) rotate(8deg) } }
	@keyframes talkNod { 0%, 100% { transform: none } 50% { transform: translateY(-3px) scale(1.06, .95) } }
	@keyframes claimPop { 0%, 100% { transform: none } 40% { transform: scale(1.18) rotate(-5deg) } 75% { transform: scale(.96) rotate(3deg) } }
	@keyframes happyNod { 0%, 100% { transform: none } 50% { transform: translateY(3px) scale(1.06, .92) } }
	@keyframes headShake { 0%, 100% { transform: none } 25% { transform: translateX(-4px) rotate(-8deg) } 75% { transform: translateX(4px) rotate(8deg) } }
	@keyframes spawnPop { 0% { transform: scale(.3) rotate(-14deg) } 60% { transform: scale(1.16) rotate(6deg) } 100% { transform: none } }
	@keyframes dizzy { 0%, 100% { transform: none } 30% { transform: rotate(-12deg) translateX(-2px) } 70% { transform: rotate(12deg) translateX(2px) } }
	@keyframes victory { 0%, 100% { transform: none } 45% { transform: translateY(-8px) scale(1.12) rotate(-8deg) } 75% { transform: translateY(-3px) rotate(8deg) } }
}
.face[data-react=voted-no], .face[data-react=oops] { box-shadow: 0 0 0 3px color-mix(in srgb, var(--error) 45%, transparent) }
.face[data-react=claimed], .face[data-react=voted-yes], .face[data-react=celebrate] { box-shadow: 0 0 0 3px color-mix(in srgb, var(--accent) 45%, transparent) }
.mention-chip { cursor: pointer; transition: filter .15s, transform .15s }
.mention-chip:hover { filter: brightness(.95) }
.claim-entry { background: color-mix(in srgb, var(--tint) 38%, transparent); border-radius: 10px; padding: 12px 10px; margin: 4px -10px }
#proposal-bar { justify-content: space-between; gap: 10px; flex-wrap: wrap }
#countdown { font: 12px var(--mono); color: var(--accent) }
#targeted {
	font-size: 12px; color: var(--muted); padding: 2px 9px; border-radius: 99px;
	border: 1px solid var(--line); background: var(--surface); transition: all .15s;
}
#targeted[aria-pressed=true] { color: var(--accent); background: var(--tint); border-color: transparent; font-weight: 600 }
.board { display: flex; flex-direction: column; min-height: 0; overflow: hidden }
.board .heading { padding: 17px var(--pad); border-bottom: 1px solid var(--line); flex-wrap: wrap }
.search, select, .icon, #noise, #recent {
	height: 34px; border-radius: 9px; color: var(--muted); font-size: 13px;
}
.search, select, #noise, #recent { border: 1px solid var(--line); background: var(--surface); padding: 0 9px }
.search { margin-left: auto; flex: 1; min-width: 70px; max-width: 220px; gap: 7px; background: var(--soft) }
.search input { width: 100%; color: var(--ink) }
.search input:focus-visible, textarea:focus-visible { outline: none }
.search:focus-within, .compose:focus-within { border-color: var(--accent); box-shadow: 0 0 0 3px var(--tint) }
.icon { display: grid; place-items: center; width: 34px }
#noise[aria-pressed=true], #recent[aria-pressed=true], #author:has(option:checked:not([value=""])) { color: var(--accent); background: var(--tint); border-color: transparent }
#scope { gap: 8px; padding: 7px var(--pad); background: var(--soft); border-bottom: 1px solid var(--line) }
#viewer { height: 27px; max-width: 40%; font-size: 12px; font-weight: 600; color: var(--ink); padding-inline: 5px; flex: none }
#legend { font-size: 12px; color: var(--muted); line-height: 1.5 }
.access { font-size: 11px; font-weight: 500; color: var(--muted); border-radius: 6px; padding: 1px 6px; background: var(--soft) }
[data-access=all] .access, [data-access=mine] .access { color: var(--accent); background: var(--tint) }
[data-access=private] .access { color: var(--violet); background: color-mix(in srgb, var(--violet) 10%, var(--surface)) }
[data-access=locked] .access { border: 1px dashed var(--line) }
article.route { align-items: center; font-size: 13px; padding-block: 10px }
article.route .face, article.route .initial { font-size: 9px }
article .row { flex-wrap: wrap; gap: 4px 9px }
article .face { cursor: pointer }
article .face:hover { outline: 2px solid var(--accent); outline-offset: 2px }
#scopeButton { margin-left: auto; font-size: 14px; color: var(--accent); font-weight: 600 }
#proposal { background: var(--tint); padding: 12px var(--pad); max-height: 25%; overflow: auto; font-size: 14px }
#vote { color: var(--accent); font-size: 13px }
#feed { flex: 1; min-height: 0; position: relative }
#log { height: 100%; overflow: auto; overscroll-behavior: contain; padding-inline: var(--pad) }
#empty { text-align: center; padding-top: 12vh; color: var(--muted) }
article { display: flex; gap: 16px; padding: 23px 0 }
article:not([hidden]) ~ article { border-top: 1px solid var(--line) }
article .face, .initial { font-size: 12px; margin-top: 2px }
.initial {
	width: 2.8em; line-height: 2.8em; text-align: center; flex: none; align-self: flex-start;
	background: var(--soft); border-radius: 50%; color: var(--muted); font-weight: bold;
}
.human .initial { background: var(--tint); color: var(--accent) }
article > div { flex: 1; min-width: 0 }
article .count { margin-left: auto }
article .md { margin-top: 5px }
.system { color: var(--muted); font-size: 13px; padding: 14px 0 }
.system .initial { font-size: 10px; margin-inline: 3px }
.md, dd { overflow-wrap: anywhere }
.md { line-height: 1.75 }
.md :is(p,ul,ol,pre,blockquote,table,hr,.code-block,h1,h2,h3,h4,h5,h6) { margin: .72em 0 }
.md :is(h1,h2,h3,h4,h5,h6) { font-size: 1.05em; line-height: 1.45; margin-top: 1.15em }
.md h1 { font-size: 1.4em }
.md h2 { font-size: 1.23em }
.md :is(ul,ol) { padding-left: 1.6em }
.md li::marker, .md a { color: var(--accent) }
.md a { text-underline-offset: 3px }
.md li + li { margin-top: .2em }
.md li:has(>input[type=checkbox]) { list-style: none }
.md input[type=checkbox] { margin: 0 .45em 0 -1.4em; accent-color: var(--accent) }
.md blockquote { border-left: 3px solid var(--accent); color: var(--muted); padding: .25em 1em }
.md hr { border: 0; border-top: 1px solid var(--line) }
.md table { display: block; max-width: 100%; width: fit-content; overflow: auto; border-collapse: collapse; font-size: .93em }
.md :is(td,th) { padding: 6px 13px; border: 1px solid var(--line); min-width: 5em }
.md th { background: var(--soft) }
.md :first-child { margin-top: 0 }
.md :last-child { margin-bottom: 0 }
mark, .md :not(pre) > code { padding: .12em .32em; border-radius: 5px }
mark { color: var(--accent); background: var(--tint) }
.md code { font: .9em/1.65 var(--mono) }
.md :not(pre) > code { color: var(--violet); background: var(--soft) }
.code-block { overflow: hidden; border-radius: 12px; background: #192431; color: #e0e9f2; font: 14px/1.6 var(--mono) }
.code-block .row { justify-content: space-between; padding: 6px 16px; font-size: 12px; background: #ffffff09; color: #b7c7d8 }
.code-block button:hover { color: white }
.md pre { overflow: auto; margin: 0; padding: 14px 16px; tab-size: 4 }
.hljs-comment, .hljs-quote { color: #92a4b9 }
.hljs-keyword, .hljs-selector-tag, .hljs-literal { color: #dcadff }
.hljs-string, .hljs-attr, .hljs-regexp { color: #93debc }
.hljs-title, .hljs-built_in, .hljs-name { color: #8ccaff }
.hljs-number, .hljs-variable, .hljs-type { color: #fac48d }
#latest {
	position: absolute; bottom: 12px; left: 50%; transform: translateX(-50%); color: var(--surface);
	background: var(--ink); padding: 6px 14px; border-radius: 24px; font-size: 13px;
}
form { padding: 12px var(--pad) 18px }
.compose { border: 1px solid var(--line); border-radius: 14px; padding: 10px; background: var(--soft); gap: 6px; align-items: flex-end }
textarea { resize: none; flex: 1; padding: 6px; line-height: 1.5; field-sizing: content; max-height: 7em }
.send { background: var(--accent); color: var(--surface); padding: 7px 16px; border-radius: 9px; font-size: 14px; font-weight: 600 }
.send:hover:not(:disabled) { filter: brightness(1.12) }
#error, #hint { font-size: 12px; margin-top: 8px }
#hint { display: flex; justify-content: space-between; color: var(--muted) }
dialog { color: inherit; padding: 26px; width: min(410px, 92vw) }
dialog::backdrop { background: #111b2966; backdrop-filter: blur(4px) }
dialog .row { gap: 16px }
#close { margin-left: auto; font-size: 24px }
dl { display: grid; grid-template-columns: auto 1fr; gap: 12px 24px; border-top: 1px solid var(--line); padding: 20px 0; margin-top: 22px }
dd { margin: 0; font-size: 14px; white-space: pre-wrap }
#only { color: var(--accent); font-size: 14px; font-weight: 600 }
#dismissal { margin-top: 18px; padding-top: 12px; border-top: 1px solid var(--line); font-size: 13px; color: var(--muted) }
#dismiss { color: var(--error); font-weight: 600; padding: 6px 0 }
#dismiss:hover { text-decoration: underline }
@media (max-width: 940px) {
	:root { --pad: 16px }
	main { gap: 14px; grid-template-columns: 240px minmax(0, 1fr) }
	.member { gap: 9px; padding-inline: 6px }
	.member .face { font-size: 11px }
	.board .heading, .controls { gap: 6px }
}
@media (max-width: 760px) {
	:root { --pad: 14px }
	body { padding: 0 }
	header { height: 50px; padding: 0 var(--pad) }
	main { display: flex; flex-direction: column; gap: 8px }
	aside { flex: none; padding: 0 var(--pad); gap: 7px }
	.mission { padding: 10px 14px; display: flex; gap: 12px; align-items: baseline; border-radius: 12px }
	.mission svg, .panel .heading, .member small, #hint span, .claims-panel, #usage { display: none }
	.quick-at { opacity: 1 }
	.resting .mission { display: grid; grid-template-columns: auto 1fr; gap: 2px 12px; padding-right: 58px }
	.resting .mission .night { width: 62px; top: 5px; right: 0 }
	#rest { grid-column: 1/-1; margin: 0; padding: 0; border: 0 }
	#rest button { margin-left: 6px }
	#scope { padding-block: 4px }
	#hint .row { flex-wrap: wrap; gap: 2px 6px }
	#members { padding-block: 8px 3px }
	.bubble { left: 8px; top: -12px; max-width: 140px }
	.label { margin: 0; flex: none; font-size: 11px; letter-spacing: 0 }
	#goal { font-size: 15px; max-height: 3.1em }
	.panel { padding: 0; border: 0; background: none; box-shadow: none; flex: auto }
	#roster { display: flex; overflow-x: auto; scrollbar-width: none }
	#members, #departed { display: flex; gap: 8px }
	.member { display: grid; grid-template-columns: auto auto; gap: 0 8px; padding: 6px 12px; background: var(--surface); font-size: 13px; line-height: 1.4 }
	.member .face { grid-row: span 2; font-size: 9px }
	.member .state { font-size: 11px; margin: 0 }
	.member .state::before { width: 5px; height: 5px; margin-right: 4px }
	#archive { border: 0; padding: 0; margin: 0; align-self: center; flex: none }
	#archive[open] { display: flex; align-items: center }
	.board { flex: 1; border-width: 1px 0 0; border-radius: 16px 16px 0 0 }
	.board .heading { padding-block: 10px }
	h2 { font-size: 15px }
	.search { flex: 1; min-width: 48px }
	.search input, textarea { font-size: 16px }
	.search input::placeholder { font-size: 13px }
	article { padding: 16px 0; gap: 10px }
	article .face, .initial { font-size: 9px }
	#proposal { padding-block: 7px; max-height: 22% }
	textarea { max-height: 4em }
	.compose { padding: 6px }
	form { padding-block: 6px 10px }
}
@media (max-width: 560px) {
	.board .heading { justify-content: space-between; padding-block: 7px }
	.search { order: 1; flex-basis: 100%; max-width: none; height: 30px }
	#count { margin-right: auto }
	select, #noise, #recent { padding-inline: 6px }
	.controls { gap: 4px }
	#author { max-width: 88px }
}
@media (max-width: 370px) {
	#count { display: none }
}
@media (max-height: 520px) {
	header, #hint { display: none }
	body { padding-block: 0 }
	.mission { padding-block: 6px }
	#goal { max-height: 1.6em }
	.board .heading, form { padding-block: 4px }
}
.reading { padding: 0; display: block; max-width: none }
.reading header, .reading aside, .reading #scope, .reading form, .reading #proposal, .reading .heading > :not(.controls), .reading .expand,
body:not(.reading) .shrink { display: none }
.reading main { display: block; height: 100% }
.reading .board { height: 100%; border: 0; border-radius: 0 }
.reading .heading { position: fixed; bottom: 12px; right: 8px; z-index: 1; border: 0; padding: 0 }
.reading .controls { background: var(--surface); border: 1px solid var(--line); padding: 3px; gap: 2px; border-radius: 12px; box-shadow: var(--shadow) }
.reading select, .reading #noise, .reading #recent { border: 0 }
.reading #clear { color: var(--accent); font-size: 12px; padding-inline: 6px }
body:not(.reading) #clear { display: none }
.reading #log { padding: 10px max(var(--pad), (100vw - 850px) / 2) 30px }
.reading #latest { bottom: 68px }
.reading.quiet :is(.heading, #latest):not(:has(:focus-visible)):not(:focus-visible) { opacity: 0; pointer-events: none }
@media (prefers-reduced-motion: no-preference) {
	.reading :is(.heading, #latest) { transition: opacity .18s }
}
</style>
</head>
<body>
<header class="row">
	<div class="row"><span class="brand">pi</span><h1>团队观测台</h1></div>
	<div class="row header-right">
		<span id="usage" class="pill" hidden></span>
		<span id="status" role="status">连接中</span>
		<button id="stop" type="button" hidden>停止团队</button>
	</div>
</header>
<main>
	<aside aria-label="团队成员">
		<section class="mission">
			<div class="label">团队目标</div>
			<svg class="night" viewBox="0 0 108 64" aria-hidden="true">
				<circle cx="73" cy="28" r="25" fill="#ffefb3" opacity=".06"/>
				<path d="M77 10a18 18 0 1 0 13 28A20 20 0 0 1 77 10" fill="#ffe6a6"/>
				<g class="stars" fill="#f4eaff">
					<path d="m35 15 1.5 5 4.5 1.5-4.5 1.5-1.5 5-1.5-5-4.5-1.5 4.5-1.5Z"/>
					<circle cx="19" cy="31" r="1.5"/><circle cx="47" cy="9" r="1"/><circle cx="96" cy="16" r="2"/>
					<circle cx="46" cy="40" r="1.5"/><circle cx="88" cy="25" r="1"/>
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
			<div id="goal" class="md">正在同步…</div>
			<div id="rest" hidden><span id="restLabel"></span><button type="button" id="composeRest">写消息 →</button></div>
		</section>
		<section class="panel">
			<div class="row heading"><h2>团队成员</h2><span class="count" id="size"></span></div>
			<div id="roster">
				<div id="members"></div>
				<details id="archive" hidden><summary id="archived"></summary><div id="departed"></div></details>
			</div>
		</section>
		<section class="panel claims-panel" id="claims-panel" hidden>
			<div class="row heading"><h2>认领账本</h2><span class="count" id="claims-count"></span></div>
			<div id="claims"></div>
		</section>
	</aside>
	<section class="board">
		<div class="row heading">
			<h2>共享白板</h2><span class="count" id="count"></span>
			<label class="search row">
				<svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true">
					<circle cx="8" cy="8" r="6"/><path d="m12 12 6 6"/>
				</svg>
				<input id="search" type="search" aria-label="搜索白板" placeholder="搜索白板">
			</label>
			<div class="row controls">
				<button id="clear" hidden>清除搜索</button>
				<select id="author" aria-label="按发帖人筛选">
					<option value="">全部成员</option>
					<option value="彭总">彭总</option>
					<option value="System">System</option>
				</select>
				<button id="noise" aria-pressed="false" title="显示认领和逐票记录">明细</button>
				<button id="recent" aria-pressed="false" title="只显示最新一条匹配的消息">最新一条</button>
				<button id="focus" class="icon" aria-label="专注模式" aria-pressed="false" title="专注模式">
					<svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true">
						<path class="expand" d="M7 3H3v4m10-4h4v4M3 13v4h4m6 0h4v-4"/>
						<path class="shrink" d="M3 7h4V3m6 0v4h4M3 13h4v4m6 0v-4h4"/>
					</svg>
				</button>
			</div>
		</div>
		<div class="row" id="scope">
			<select id="viewer" aria-label="查看成员可读范围"><option value="">全局视角</option></select>
			<span id="legend">白板全员可读 · 私信仅显示收件人</span>
		</div>
		<section id="proposal" hidden>
			<div class="row" id="proposal-bar"><strong id="vote"></strong><span id="countdown"></span></div>
			<div id="question" class="md"></div>
			<small id="voters"></small>
		</section>
		<div id="feed">
			<div id="log" role="log" tabindex="0" aria-label="白板记录"><p id="empty" hidden></p></div>
			<button id="latest" hidden>回到最新 ↓</button>
		</div>
		<form id="form">
			<div class="row compose">
				<textarea id="text" aria-label="发送到白板" aria-describedby="hint" placeholder="连接中" rows="1" maxlength="${messageLimit}" disabled></textarea>
				<button class="send" id="send" type="submit" title="Enter 发送，Shift + Enter 换行" disabled>发送 ↑</button>
			</div>
			<div id="hint" hidden>
				<div class="row">
					<button id="targeted" type="button" aria-pressed="false" title="优先提醒指定成员或全员">紧急提醒</button>
					<small id="hint-text">留言不提醒 · @ 公开点名 · /dm 私信</small>
				</div>
				<span>Enter 发送 · Shift + Enter 换行</span>
			</div>
			<p id="error" role="alert" hidden></p>
		</form>
	</section>
</main>
<dialog id="detail" aria-labelledby="name">
	<div class="row">
		<span class="face" aria-hidden="true"><span class="doze"></span></span>
		<div><h2 id="name"></h2><span class="state" id="state"></span></div>
		<button id="close" class="icon" aria-label="关闭">×</button>
	</div>
	<dl id="facts"></dl>
	<div class="row">
		<button id="mention" class="send"></button>
		<button id="only">只看发帖</button>
		<button id="scopeButton">查看可读范围</button>
	</div>
	<div id="dismissal" hidden>
		<button type="button" id="dismiss">辞退成员</button>
		<span id="lastPeer" hidden>最后一名成员不能辞退。如需结束，请停止团队。</span>
	</div>
</dialog>
${scripts}
<script>
const $ = id => document.getElementById(id);
const states = { running: '工作中', idle: '待命', sleeping: '定时休眠', resting: '休息中', stalled: '响应停滞', killed: '已退出' };
const viewer = $('viewer');
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
let nextWake;
const routedRows = new Map();
const clock = new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
const roster = new Map();
const log = $('log'), detail = $('detail'), text = $('text');
const authorFilter = $('author');
let humanName = '彭总';
let lastSeq = 0, matches = 0, query = '', sending = false, hydrated = false;
let single = false, lastMatch, currentGoal, currentQuestion, currentProposal, currentClaims = [];
let urgentMode = false, pollInFlight = false, pollQueued = false, pollTimer, stopConfirmTimer;
let mentionRegex = buildMentionRegex();
function displayState(member) {
	if (member.state === 'killed') return 'killed';
	if (member.stalled) return 'stalled';
	if (member.state === 'idle' && document.body.classList.contains('resting')) return 'resting';
	return member.state;
}

function restScene(members, status, proposal) {
	const living = members.filter(m => m.state !== 'killed');
	const resting = living.length > 0 && !proposal && status !== 'terminated' && status !== 'offline' &&
		living.every(m => !m.stalled && (m.state === 'idle' || m.state === 'sleeping'));
	document.body.classList.toggle('resting', resting);
	$('rest').hidden = !resting;
	nextWake = undefined;
	if (!resting) return;
	for (const m of living) if (m.wakeAt && (!nextWake || m.wakeAt < nextWake)) nextWake = m.wakeAt;
	$('restLabel').textContent = status === 'completed' ? '本轮完成 · 全员休息' : '全员休息 · @ 可唤醒';
	if (nextWake) updateRestClock();
}

function updateRestClock() {
	if (!nextWake) return;
	const left = Math.max(0, Math.ceil((nextWake - Date.now()) / 1000));
	$('restLabel').textContent = '全员休息 · ' + (left ? Math.floor(left / 60) + ':' + String(left % 60).padStart(2,'0') + ' 后有人醒来' : '等待唤醒');
}

$('composeRest').onclick = () => text.focus();

function formatTokens(n) {
	if (n >= 1000000) return (n / 1000000).toFixed(1) + 'M';
	if (n >= 1000) return (n / 1000).toFixed(1) + 'k';
	return String(n);
}

function statusLabel(status) {
	return {
		active: '协作中',
		completed: '本轮已完成 · 可继续',
		waiting: '等待' + humanName + '指示',
		terminated: '已终止',
		offline: '连接中断，正在重试'
	}[status] || status;
}

function buildMentionRegex() {
	const known = [...roster.keys(), humanName, '彭总', 'all', 'everyone', '全员', '所有人']
		.filter((v, i, arr) => v && arr.indexOf(v) === i)
		.sort((a, b) => b.length - a.length)
		.map(name => name.replace(/[.*+?^$()|[\]\\{}]/g, '\\$&'));
	return new RegExp('(@(?:' + known.join('|') + '|[A-Za-z][A-Za-z0-9_-]*))', 'g');
}

function insertMention(name) {
	if (text.disabled || sending) return;
	const token = '@' + name + ' ';
	if (text.value.length - (text.selectionEnd - text.selectionStart) + token.length > text.maxLength) return;
	text.setRangeText(token, text.selectionStart, text.selectionEnd, 'end');
	text.focus();
	updateSend();
}

function reactMember(name, kind, message, tone = '', durationMs = 4200) {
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
	reactMember(name, 'poked', message || states[displayState(item.member)], 'accent', 2200);
}

// Animate only live events between visible peers. No body or read receipt travels with the envelope.
function flyLetter(author, target) {
	if (reducedMotion.matches || document.hidden || detail.open || document.body.classList.contains('reading')) return;
	const a = roster.get(author)?.faceEl.getBoundingClientRect();
	const b = roster.get(target)?.faceEl.getBoundingClientRect();
	const panel = $('roster').parentElement.getBoundingClientRect();
	if (!a || !b || ![a,b].every(r => r.width && r.left >= panel.left && r.right <= panel.right && r.top >= panel.top && r.bottom <= panel.bottom)) return;
	const letter = element('span', 'letter');
	letter.setAttribute('aria-hidden', 'true');
	letter.style.left = a.left + a.width / 2 - 11 + 'px';
	letter.style.top = a.top + a.height / 2 - 8 + 'px';
	document.body.append(letter);
	const x = b.left - a.left, y = b.top - a.top;
	const flight = letter.animate([
		{ transform: 'scale(.5)', opacity: 0 },
		{ transform: 'translate(' + (x/2 + (y ? 35 : 0)) + 'px,' + (y/2 - (x ? 16 : 0)) + 'px) rotate(-12deg)', opacity: 1 },
		{ transform: 'translate(' + x + 'px,' + y + 'px) scale(.75)', opacity: 0 }
	], { duration: 650, easing: 'ease-in-out' });
	flight.onfinish = flight.oncancel = () => letter.remove();
}

function handleEntryReactions(entry) {
	const { seq, author, kind, text: body, mentions } = entry;
	if (kind === 'announcement') {
		if (roster.has(author)) reactMember(author, 'talking', '提醒全员', 'violet');
		for (const name of roster.keys()) if (name !== author) reactMember(name, 'pinged', '全员提醒 #' + seq, 'violet');
		return;
	}
	if (author === humanName || author === 'Human') {
		if (!mentions?.length) return;
		for (const name of mentions) reactMember(name, 'pinged', (kind === 'direct' ? '有私信 #' : '公开点名 #') + seq, 'accent');
		return;
	}
	if (kind === 'claim' && roster.has(author)) {
		const parts = body.split(String.fromCharCode(96));
		const shortKey = parts.length >= 3 ? parts[1].slice(0, 18) : '';
		if (body.startsWith('认领')) {
			reactMember(author, 'claimed', shortKey ? ('认领 ' + shortKey) : '已认领任务', 'accent');
		} else {
			reactMember(author, 'talking', shortKey ? ('释放 ' + shortKey) : '已交接', '');
		}
		return;
	}
	if ((kind === 'message' || kind === 'mention' || kind === 'direct') && roster.has(author)) {
		if (body.includes('刚刚会话出了点异常')) {
			reactMember(author, 'oops', '刚刚卡了一下...', 'warn', 5000);
			return;
		}
		if (mentions?.length) {
			reactMember(author, 'talking', mentions.length === 1 ? '发给 ' + mentions[0] : '发给 ' + mentions.length + ' 人', '', 2600);
			mentions.forEach((target, idx) => {
				if (kind === 'direct' && idx < 3) flyLetter(author, target);
				setTimeout(() => {
					const reply = author + (kind === 'direct' ? ' 的私信 #' : ' 点名 #') + seq;
					reactMember(target, 'pinged', reply, 'accent');
				}, reducedMotion.matches ? 0 : 480 + idx * 60);
			});
		} else {
			reactMember(author, 'talking', '同步了进展', '', 2800);
		}
		return;
	}
	if (kind === 'lifecycle') {
		if (body.includes('joined via') && mentions?.length) {
			reactMember(mentions[0], 'spawned', '前来报到！', 'violet');
		} else if (body.includes('sleep timer elapsed') && mentions?.length) {
			reactMember(mentions[0], 'awake', '睡醒继续干！', 'violet');
		} else if (body.includes('Team completed this round')) {
			const living = [...roster.keys()].filter(n => roster.get(n)?.member?.state !== 'killed');
			living.forEach((name, idx) => {
				setTimeout(() => reactMember(name, 'celebrate', '收工大吉！', 'accent', 5500), idx * 110);
			});
		}
		return;
	}
	if (kind === 'consensus') {
		if (/^Proposal #\d+ \((?:decision|complete)\) by /.test(body)) {
			const living = [...roster.keys()].filter(n => roster.get(n)?.member?.state !== 'killed');
			living.forEach((name, idx) => {
				setTimeout(() => reactMember(name, 'pinged', '来复核了', 'violet', 3600), idx * 90);
			});
			return;
		}
		const votedMatch = /^Proposal #\d+, round \d+: (.+?) voted/.exec(body);
		if (votedMatch && roster.has(votedMatch[1])) {
			reactMember(votedMatch[1], 'voted-yes', '已投一票', 'accent', 3200);
			return;
		}
		for (const line of body.split('\n')) {
			const voteLine = /^([^:\n]+): (yes|no) - /.exec(line);
			if (!voteLine || !roster.has(voteLine[1])) continue;
			if (voteLine[2] === 'yes') reactMember(voteLine[1], 'voted-yes', '核验通过', 'accent', 4200);
			else reactMember(voteLine[1], 'voted-no', '发现问题！', 'warn', 5000);
		}
	}
}

function element(tag, className, content) {
	const node = document.createElement(tag);
	node.className = className;
	if (content !== undefined) node.textContent = content;
	return node;
}

// Keep board content out of HTML sinks: only the Markdown structure creates elements.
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
				if (token.tokens) {
					renderTokens(parent, token.tokens);
					continue;
				}
				for (const [index, part] of token.text.split(mentionRegex).entries()) {
					if (index % 2) {
						const chip = element('mark', 'mention-chip', part);
						const targetName = part.slice(1);
						if (roster.has(targetName)) {
							chip.title = '定位 ' + targetName;
							chip.onclick = () => spotlightMember(targetName);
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
			case 'code':
				parent.append(codeBlock(token));
				continue;
			case 'codespan':
				parent.append(element('code', '', token.text));
				continue;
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
		renderTokens(node, marked.lexer(source));
	} catch {
		// One malformed post must not block the rest of the feed.
		node.textContent = source;
	}
}

function face(look) {
	const icon = element('span', 'face');
	icon.dataset.look = look;
	icon.setAttribute('aria-hidden', 'true');
	return icon;
}

function showMember(name) {
	const { member, look } = roster.get(name);
	detail.dataset.state = displayState(member);
	detail.querySelector('.face').dataset.look = look;
	$('name').textContent = name;
	$('state').textContent = member.departure ? '已离职' : states[detail.dataset.state];
	$('dismissal').hidden = member.state === 'killed' || text.disabled;
	$('dismiss').hidden = $('members').childElementCount <= 1;
	$('lastPeer').hidden = !$('dismiss').hidden;
	$('scopeButton').hidden = member.state === 'killed';
	const facts = $('facts');
	facts.replaceChildren();
	function fact(label, value) {
		facts.append(element('dt', '', label), element('dd', '', value));
	}
	if (member.activity) fact('动态', member.activity);
	if (member.wakeAt) fact('唤醒时间', new Date(member.wakeAt).toLocaleString('zh-CN'));
	if (member.model) fact('模型', member.model + (member.thinkingLevel && member.thinkingLevel !== 'off' ? ' (' + member.thinkingLevel + ')' : ''));
	const owned = currentClaims.filter(c => c.owner === name).map(c => c.key);
	if (owned.length) fact('当前认领', owned.join('、'));
	if (member.usage) {
		const totalTok = (member.usage.inputTokens || 0) + (member.usage.outputTokens || 0);
		const costStr = member.usage.cost ? (' · $' + member.usage.cost.toFixed(4)) : '';
		fact('用量', member.usage.turns + ' 轮 · ' + formatTokens(totalTok) + ' tokens' + costStr);
	}
	fact('来源', member.parent ? '@' + member.parent : '初始成员');
	fact('子成员', member.children);
	fact('白板已取至', '#' + member.offset + (member.nextStart ? '（下一条未取完）' : ''));
	fact('未打开提醒', String(member.unopened));
	fact('最近会话活动', new Date(member.lastProgress).toLocaleTimeString('zh-CN'));
	$('mention').hidden = member.state === 'killed' || text.disabled || sending;
	$('mention').disabled = text.value.length - (text.selectionEnd - text.selectionStart) + name.length + 2 > text.maxLength;
	$('mention').textContent = '@' + name;
	if (!detail.open) detail.showModal();
}

$('close').onclick = () => detail.close();
$('dismiss').onclick = async () => {
	const name = $('name').textContent;
	if (!confirm('确认辞退 ' + name + '？将停止该成员、释放认领并取消当前投票。白板记录会保留，并标注“已离职”。')) return;
	const button = $('dismiss');
	button.disabled = true;
	try {
		const response = await fetch('dismiss', {
			method: 'POST', headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ name }), signal: AbortSignal.timeout(10000)
		});
		if (response.status === 409) throw new Error('成员状态已变化或只剩最后一人。');
		if (!response.ok) throw new Error('HTTP ' + response.status);
		if ($('name').textContent === name) detail.close();
	} catch (error) {
		alert('辞退失败：' + error.message);
	} finally {
		button.disabled = false;
		schedulePoll(0);
	}
};
$('scopeButton').onclick = () => {
	viewer.value = $('name').textContent;
	detail.close();
	updateScope();
};
$('only').onclick = () => {
	authorFilter.value = $('name').textContent;
	detail.close();
	filterEntries();
};
$('mention').onclick = () => {
	const name = $('name').textContent;
	detail.close();
	insertMention(name);
	reactMember(name, 'poked', '已选中 · 尚未发送', 'accent', 1900);
};

function updateClaims(claims) {
	currentClaims = claims || [];
	const panel = $('claims-panel');
	panel.hidden = currentClaims.length === 0;
	$('claims-count').textContent = currentClaims.length;
	const list = $('claims');
	list.replaceChildren();
	for (const claim of currentClaims) {
		const row = element('button', 'claim-item');
		row.type = 'button';
		row.title = claim.note ? (claim.key + ' — ' + claim.note) : claim.key;
		row.append(element('code', '', claim.key), element('span', 'claim-owner', '@' + claim.owner));
		row.onclick = () => spotlightMember(claim.owner, '负责 ' + claim.key.slice(0, 14));
		list.append(row);
	}
}

function updateUsage(usage) {
	const el = $('usage');
	if (!usage) { el.hidden = true; return; }
	const totalTok = (usage.inputTokens || 0) + (usage.outputTokens || 0);
	const budget = usage.maxTurnsPerRound > 0 ? ('/' + usage.maxTurnsPerRound) : '';
	el.textContent = '轮次 ' + usage.roundTurns + budget + ' · ' + formatTokens(totalTok) + ' tok';
	const costText = usage.cost ? (' · 约 $' + usage.cost.toFixed(4)) : '';
	el.title = '累计 ' + usage.turns + ' 轮 · 输入 ' + formatTokens(usage.inputTokens || 0) + ' / 输出 ' + formatTokens(usage.outputTokens || 0) + costText;
	el.hidden = false;
}

function updateCountdown() {
	const el = $('countdown');
	if (!currentProposal?.deadlineAt) { el.textContent = ''; return; }
	const left = Math.max(0, Math.ceil((currentProposal.deadlineAt - Date.now()) / 1000));
	const mm = Math.floor(left / 60);
	const ss = String(left % 60).padStart(2, '0');
	el.textContent = (currentProposal.extended ? '审校中已顺延 · ' : '本轮剩余 ') + mm + ':' + ss;
}
setInterval(() => { updateCountdown(); updateRestClock(); }, 1000);

function updateRoster(members) {
	let changed = false;
	for (const member of members) {
		const { name, state, activity } = member;
		if (!roster.has(name)) {
			changed = true;
			const look = roster.size % 6;
			const wrap = element('div', 'member-wrap');
			const button = element('button', 'row member');
			button.type = 'button';
			const faceEl = face(look);
			const badge = element('span', 'unread');
			faceEl.append(element('span', 'doze'), badge);
			const label = element('span', '');
			label.append(element('strong', '', name), element('small', ''));
			const stateEl = element('span', 'state');
			button.append(faceEl, label, stateEl);
			button.onclick = () => showMember(name);
			const quickAt = element('button', 'quick-at', '@');
			quickAt.type = 'button';
			quickAt.title = '快速 @' + name;
			quickAt.setAttribute('aria-label', '快速 @' + name);
			quickAt.onclick = () => {
				insertMention(name);
				reactMember(name, 'poked', '已选中 · 尚未发送', 'accent', 1900);
			};
			const bubble = element('div', 'bubble');
			bubble.setAttribute('aria-hidden', 'true');
			wrap.append(button, quickAt, bubble);
			const option = new Option(name + ' 视角', name);
			viewer.add(option);
			roster.set(name, { look, wrap, button, faceEl, stateEl, quickAt, bubble, badge, option });
			const authorOption = new Option(name, name);
			authorFilter.add(authorOption);
			roster.get(name).authorOption = authorOption;
		}
		const item = roster.get(name);
		const { wrap, button, stateEl, quickAt } = item;
		const group = state === 'killed' ? $('departed') : $('members');
		if (wrap.parentNode !== group) group.append(wrap);
		const previous = item.member;
		const mode = displayState(member);
		button.dataset.state = mode;
		stateEl.textContent = member.departure ? '已离职' : states[mode];
		if (member.departure && !previous?.departure) {
			item.authorOption.textContent = name + '（已离职）';
			for (const row of log.querySelectorAll('article')) {
				if (row.dataset.author === name) row.querySelector('.byline').textContent = item.authorOption.textContent;
			}
		}
		item.option.disabled = quickAt.hidden = state === 'killed';
		if (state === 'killed' && viewer.value === name) {
			viewer.value = '';
			updateScope();
		}
		item.badge.hidden = !member.unopened || state === 'killed';
		item.badge.textContent = member.unopened > 99 ? '99+' : String(member.unopened);
		button.querySelector('small').textContent = member.wakeAt ? '唤醒 ' + clock.format(member.wakeAt) :
			[activity,member.unopened ? member.unopened + ' 条未打开' : ''].filter(Boolean).join(' · ');
		item.member = member;
		if (previous && previous.state !== 'running' && mode === 'running') reactMember(name, 'awake', '开始工作', 'accent', 1800);
		if (member.stalled && !previous?.stalled) reactMember(name, 'oops', '响应停滞', 'warn');
	}
	$('size').textContent = $('members').childElementCount;
	const archived = $('departed').childElementCount;
	$('archive').hidden = !archived;
	$('archived').textContent = ($('members').childElementCount ? '已离职 · ' : '已退出 · ') + archived;
	if (changed) mentionRegex = buildMentionRegex();
	if (detail.open) showMember($('name').textContent);
}

function markAccess(row, entry) {
	const name = viewer.value;
	const addressed = entry.mentions.includes(name);
	if (entry.kind === 'mention') {
		const who = name ? (addressed ? '已点名' : '未点名') + name : '仅提醒 ' + entry.mentions.join('、');
		row.dataset.access = addressed ? 'mine' : 'public';
		row.querySelector('.access').textContent = '全员可读 · ' + who;
		return;
	}
	const allowed = addressed || name === entry.author;
	row.dataset.access = !name ? 'private' : allowed ? 'mine' : 'locked';
	row.querySelector('.access').textContent = !name ? '仅收发双方可读' : name + (allowed ? '可读' : '不可读');
}

function updateScope() {
	$('legend').textContent = viewer.value ? '标注可读范围与点名对象 · 不代表已读' : '白板全员可读 · 私信仅显示收件人';
	for (const [row,entry] of routedRows) markAccess(row, entry);
}
viewer.onchange = updateScope;

function appendEntry(entry) {
	const { seq, author, kind, text: body, time } = entry;
	const isHuman = author === humanName || author === '彭总' || author === 'Human';
	const cls = isHuman ? 'human' : author === 'System' ? 'system' : kind === 'claim' ? 'claim-entry' : '';
	const row = element('article', cls);
	const authorInfo = roster.get(author);
	const icon = authorInfo ? face(authorInfo.look) : element('span', 'initial', author[0]);
	if (authorInfo) {
		icon.removeAttribute('aria-hidden');
		icon.setAttribute('aria-label', '查看 ' + author + ' 详情');
		icon.setAttribute('role','button');
		icon.tabIndex = 0;
		icon.onclick = () => showMember(author);
		icon.onkeydown = event => {
			if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); showMember(author); }
		};
	}
	const bodyEl = element('div', '');
	const heading = element('div', 'row');
	const date = new Date(time);
	const timestamp = element('time', '', clock.format(date));
	timestamp.dateTime = date.toISOString();
	timestamp.title = date.toLocaleString('zh-CN');
	heading.append(element('strong', 'byline', authorInfo?.authorOption.textContent ?? author), timestamp);
	if (kind === 'direct') {
		row.classList.add('route');
		heading.append(element('span','access'),element('span','',body));
		routedRows.set(row, entry);
	} else if (kind === 'mention') {
		heading.append(element('span', 'access'));
		routedRows.set(row, entry);
	} else if (kind === 'announcement' || kind === 'message' || kind === 'goal') {
		row.dataset.access = kind === 'announcement' ? 'all' : 'public';
		heading.append(element('span','access',kind === 'announcement' ? '全员可读 · 全员提醒' : kind === 'message' ? '全员可读 · 不提醒' : '全员可读'));
	}
	heading.append(element('span', 'count', '#' + seq));
	bodyEl.append(heading);
	if (kind !== 'direct') {
		const message = element('div', 'md');
		markdown(message, body);
		bodyEl.append(message);
	}
	row.append(icon, bodyEl);
	row.dataset.author = author;
	if (kind === 'direct' || kind === 'mention') markAccess(row, entry);
	row.dataset.detail = String(kind === 'claim' || (kind === 'consensus' && / voted \(\d+\/\d+\)\.$/.test(body)));
	row.dataset.search = (heading.textContent + ' ' + body).toLowerCase();
	applyFilter(row);
	log.append(row);
	lastSeq = seq;
	if (hydrated) handleEntryReactions(entry);
}

function applyFilter(row) {
	row.hidden = (!query && !authorFilter.value && $('noise').getAttribute('aria-pressed') !== 'true' && row.dataset.detail === 'true')
		|| (authorFilter.value !== '' && row.dataset.author !== authorFilter.value)
		|| (query !== '' && !row.dataset.search.includes(query));
	if (row.hidden) return;
	if (single && lastMatch) lastMatch.hidden = true;
	else matches++;
	lastMatch = row;
}

function filterEntries() {
	query = $('search').value.trim().toLowerCase();
	$('clear').hidden = !query;
	matches = 0;
	lastMatch = undefined;
	for (const row of log.querySelectorAll('article')) applyFilter(row);
	updateCount();
	if (single) log.scrollTop = 0;
	else toBottom();
}

function updateCount() {
	$('count').textContent = matches;
	$('empty').hidden = matches > 0;
	$('empty').textContent = query || authorFilter.value ? '没有匹配的记录' : '白板上还没有消息';
}

function atBottom() {
	return log.scrollHeight - log.scrollTop - log.clientHeight < 40;
}

function toBottom() {
	log.scrollTop = log.scrollHeight;
	$('latest').hidden = true;
}

new ResizeObserver(() => {
	if (!single && ($('latest').hidden || atBottom())) toBottom();
}).observe(log);
log.onscroll = () => { $('latest').hidden = single || atBottom(); };
$('latest').onclick = toBottom;
$('noise').onclick = () => {
	$('noise').setAttribute('aria-pressed',String($('noise').getAttribute('aria-pressed') !== 'true'));
	filterEntries();
};
$('search').oninput = filterEntries;
authorFilter.onchange = filterEntries;
function clearSearch() {
	$('search').value = '';
	filterEntries();
}
$('clear').onclick = clearSearch;
$('recent').onclick = () => {
	single = !single;
	$('recent').setAttribute('aria-pressed', single);
	$('latest').hidden = true;
	filterEntries();
};

let hideTimer;
function revealControls() {
	if (!document.body.classList.contains('reading')) return;
	document.body.classList.remove('quiet');
	clearTimeout(hideTimer);
	hideTimer = setTimeout(() => document.body.classList.add('quiet'), 2400);
}
document.addEventListener('pointermove', revealControls);
document.addEventListener('pointerdown', revealControls);

function toggleFocus() {
	const follow = !single && atBottom();
	const anchor = follow ? null : [...log.querySelectorAll('article:not([hidden])')].find(row => row.offsetTop + row.offsetHeight > log.scrollTop);
	const offset = anchor && anchor.offsetTop - log.scrollTop;
	const reading = document.body.classList.toggle('reading');
	revealControls();
	$('focus').setAttribute('aria-pressed', reading);
	$('focus').title = reading ? '退出专注模式 (Esc)' : '专注模式';
	if (follow) toBottom();
	else if (anchor) log.scrollTop = anchor.offsetTop - offset;
	log.focus({ preventScroll: true });
}
$('focus').onclick = toggleFocus;
document.addEventListener('keydown', event => {
	if (event.key === 'Escape' && document.body.classList.contains('reading')) toggleFocus();
});

function updateSend() {
	const value = text.value.trim();
	const tags = [...value.matchAll(/(?<![\w@])@([^\s@]+)/gu)].map(m => m[1]);
	const allCount = tags.filter(tag => /^all(?![\w-])/i.test(tag)).length;
	const everyone = allCount > 0;
	const mixed = everyone && allCount !== tags.length;
	const privateMail = /^(?:[!！]\s*)?\/dm(?:\s|$)/i.test(value);
	const badPrivate = privateMail && (everyone || !tags.length);
	const invalid = mixed || badPrivate || (urgentMode && !tags.length);
	const hint = $('hint-text');
	hint.textContent = badPrivate ? '私信必须 @指定成员，不能 @all' : mixed ? '请分开发送 @all 和点名消息' :
		urgentMode && !tags.length ? '请加 @名字 或 @all' : privateMail ? '私信 · 仅收发双方可读' :
		everyone ? '全员可读 · 提醒所有在场成员' : tags.length ? '全员可读 · 仅提醒点名成员' :
		value ? '全员可读 · 只留在白板，不提醒' : '留言不提醒 · @ 公开点名 · /dm 私信';
	hint.style.color = invalid ? 'var(--error)' : privateMail ? 'var(--violet)' : '';
	$('send').textContent = privateMail ? '发私信 ↑' : tags.length ? '公开发送 ↑' : '留言 ↑';
	$('send').disabled = text.disabled || sending || !value || invalid;
}

function setStatus(status) {
	const label = status === 'active' && document.body.classList.contains('resting') ? '全员休息' : statusLabel(status);
	if ($('status').dataset.status === status && $('status').textContent === label) return;
	$('status').dataset.status = status;
	$('status').textContent = label;
	text.disabled = status === 'terminated' || status === 'offline';
	$('hint').hidden = text.disabled;
	$('stop').hidden = status === 'terminated' || status === 'offline';
	text.placeholder = text.disabled ? label : status === 'active' ? '留言、@名字、@all 或 /dm @名字' : '留言不会唤醒团队，请用 @名字 或 @all';
	updateSend();
}

function updateTargetedUi() {
	const btn = $('targeted');
	btn.setAttribute('aria-pressed', String(urgentMode));
	updateSend();
}
$('targeted').onclick = () => {
	urgentMode = !urgentMode;
	updateTargetedUi();
};

const stopBtn = $('stop');
stopBtn.onclick = async () => {
	if (stopBtn.dataset.confirm !== 'true') {
		stopBtn.dataset.confirm = 'true';
		stopBtn.textContent = '确认停止？';
		clearTimeout(stopConfirmTimer);
		stopConfirmTimer = setTimeout(() => {
			delete stopBtn.dataset.confirm;
			stopBtn.textContent = '停止团队';
		}, 3500);
		return;
	}
	clearTimeout(stopConfirmTimer);
	stopBtn.disabled = true;
	stopBtn.textContent = '正在停止…';
	try {
		const res = await fetch('stop', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: '{}',
			signal: AbortSignal.timeout(10000)
		});
		if (!res.ok && res.status !== 409) throw new Error('HTTP ' + res.status);
		schedulePoll(0);
	} catch (error) {
		$('error').textContent = '停止失败：' + error.message;
		$('error').hidden = false;
	} finally {
		delete stopBtn.dataset.confirm;
		stopBtn.disabled = false;
		stopBtn.textContent = '停止团队';
	}
};

let sseConnected = false;
function schedulePoll(delayMs) {
	clearTimeout(pollTimer);
	pollTimer = setTimeout(poll, delayMs);
}

async function poll() {
	if (pollInFlight) { pollQueued = true; return; }
	pollInFlight = true;
	let more = false;
	try {
		const response = await fetch('state?after=' + lastSeq, { cache: 'no-store', signal: AbortSignal.timeout(15000) });
		if (!response.ok) throw new Error(response.statusText);
		const { goal, humanAuthor: boss, status, members, claims, proposal, usage, entries, latest } = await response.json();
		if (boss && boss !== humanName) {
			humanName = boss;
			if (authorFilter.options[1]) {
				authorFilter.options[1].value = boss;
				authorFilter.options[1].textContent = boss;
			}
			mentionRegex = buildMentionRegex();
		}
		const follow = atBottom();
		restScene(members,status,proposal);
		setStatus(status);
		updateClaims(claims);
		updateRoster(members);
		updateUsage(usage);
		if (currentGoal !== goal) {
			markdown($('goal'), goal);
			currentGoal = goal;
		}
		currentProposal = proposal;
		$('proposal').hidden = !proposal;
		if (proposal) {
			const kind = proposal.kind === 'complete' ? '完成确认' : '决策提案';
			const by = proposal.author ? (' · @' + proposal.author + ' 发起') : '';
			$('vote').textContent = kind + ' #' + proposal.id + by + ' · 第 ' + proposal.round + ' 轮 · ' + proposal.voted.length + '/' + proposal.total + ' 已投票';
			if (currentQuestion !== proposal.text) {
				markdown($('question'), proposal.text);
				currentQuestion = proposal.text;
			}
			$('voters').textContent = proposal.voted.length ? ('已投票：' + proposal.voted.join('、')) : '等待成员独立核验并投票…';
			updateCountdown();
		}
		const previous = lastMatch;
		for (const entry of entries) appendEntry(entry);
		if (!hydrated && lastSeq >= latest) hydrated = true;
		updateCount();
		if (single) {
			if (previous !== lastMatch) log.scrollTop = 0;
		} else if (follow) toBottom();
		more = entries.length && lastSeq < latest;
	} catch {
		restScene([], 'offline');
		setStatus('offline');
	} finally {
		pollInFlight = false;
		const next = more || pollQueued ? 0 : (sseConnected ? 4500 : 1500);
		pollQueued = false;
		schedulePoll(next);
	}
}

if (typeof EventSource === 'function') {
	const events = new EventSource('events');
	events.addEventListener('open', () => { sseConnected = true; });
	events.addEventListener('update', () => { schedulePoll(0); });
	events.addEventListener('error', () => { sseConnected = false; });
}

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
			body: JSON.stringify({ text: text.value.trim(), urgent: urgentMode }), signal: AbortSignal.timeout(15000)
		});
		if (!response.ok) throw new Error('HTTP ' + response.status + ' ' + response.statusText);
		text.value = '';
		urgentMode = false;
		updateTargetedUi();
		clearSearch();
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
poll();
</script>
</body>
</html>`;
}
