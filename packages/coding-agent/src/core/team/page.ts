import { readFileSync } from "node:fs";
import { join } from "node:path";
import { getExportTemplateDir } from "../../config.ts";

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
#status, .heading .count { padding: 4px 10px; border-radius: 20px; background: var(--soft) }
#status::before, .state::before {
	content: ''; display: inline-block; width: 6px; height: 6px; margin: 0 7px 2px 0;
	background: currentColor; border-radius: 50%;
}
#status[data-status=active] { color: var(--accent); background: var(--tint); padding: 5px 13px }
[data-state=running] .state { color: var(--accent) }
#status[data-status=offline], #error { color: var(--error) }
[data-state=sleeping] .state { color: var(--violet) }
main { display: grid; grid-template-columns: clamp(270px, 24vw, 330px) minmax(0, 1fr); gap: 22px }
aside { display: flex; flex-direction: column; gap: 18px; min-height: 0 }
.mission, .panel, .board, dialog {
	background: var(--surface); border: 1px solid var(--line); border-radius: 20px; box-shadow: var(--shadow);
}
.mission {
	position: relative; overflow: hidden; padding: 24px; flex: none; color: #fff; border: 0;
	background: radial-gradient(ellipse at top right, #2a726e, transparent 78%), #162e38;
}
.label { font-size: 12px; font-weight: 600; letter-spacing: .14em; color: #a6eade; margin-bottom: 16px }
.mission svg { position: absolute; top: -15px; right: -18px; width: 140px; color: #b1eeda; opacity: .7 }
#goal { font-size: 18px; font-weight: 550; line-height: 1.55; max-height: 24dvh; overflow: auto; position: relative }
#goal :is(h1,h2,h3,h4,h5,h6) { font-size: inherit }
#goal :is(a,mark) { color: #a6eade }
#goal :is(mark,:not(pre)>code,th,blockquote) { background: #ffffff16; color: inherit }
.panel { padding: 20px 12px 12px; overflow: auto; flex: 1 }
.panel .heading { margin: 0 10px 14px }
.heading .count { font-size: 12px; padding: 3px 8px }
.member {
	width: 100%; padding: 14px 10px; text-align: left; gap: 12px; border-radius: 12px;
	transition: background .15s;
}
.member:hover, .member:focus-visible, .icon:hover { background: var(--soft) }
.member span { min-width: 0 }
.member strong, .member small { display: block; white-space: nowrap; text-overflow: ellipsis; overflow: hidden }
.member small { font: 12px/1.5 var(--mono); margin-top: 2px }
.member .face { font-size: 13px }
.member .state { margin-left: auto }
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
[data-state=sleeping] .face::before, [data-state=killed] .face::before { transform: scaleY(.21) }
@media (prefers-reduced-motion: no-preference) {
	[data-state=running] .face { animation: float 3s ease-in-out infinite }
	[data-state=running] .face::before, [data-state=idle] .face::before { animation: blink 5s infinite }
	.member:nth-child(even) .face, .member:nth-child(even) .face::before { animation-delay: -1.4s }
	@keyframes float { 50% { transform: translateY(-3px) rotate(4deg) } }
	@keyframes blink { 0%, 44%, 48%, 100% { transform: none } 46% { transform: scaleY(.1) } }
}
.board { display: flex; flex-direction: column; min-height: 0; overflow: hidden }
.board .heading { padding: 17px var(--pad); border-bottom: 1px solid var(--line); flex-wrap: wrap }
.search, select, .icon, #recent {
	height: 34px; border-radius: 9px; color: var(--muted); font-size: 13px;
}
.search, select, #recent { border: 1px solid var(--line); background: var(--surface); padding: 0 9px }
.search { margin-left: auto; flex: 1; min-width: 70px; max-width: 220px; gap: 7px; background: var(--soft) }
.search input { width: 100%; color: var(--ink) }
.search input:focus-visible, textarea:focus-visible { outline: none }
.search:focus-within, .compose:focus-within { border-color: var(--accent); box-shadow: 0 0 0 3px var(--tint) }
.icon { display: grid; place-items: center; width: 34px }
#recent[aria-pressed=true], #author:has(option:checked:not([value=""])) { color: var(--accent); background: var(--tint); border-color: transparent }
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
	.mission svg, .panel .heading, .member small, #hint span { display: none }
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
	select, #recent { padding-inline: 6px }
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
.reading header, .reading aside, .reading form, .reading #proposal, .reading .heading > :not(.controls), .reading .expand,
body:not(.reading) .shrink { display: none }
.reading main { display: block; height: 100% }
.reading .board { height: 100%; border: 0; border-radius: 0 }
.reading .heading { position: fixed; bottom: 12px; right: 8px; z-index: 1; border: 0; padding: 0 }
.reading .controls { background: var(--surface); border: 1px solid var(--line); padding: 3px; gap: 2px; border-radius: 12px; box-shadow: var(--shadow) }
.reading select, .reading #recent { border: 0 }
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
	<span id="status" role="status">连接中</span>
</header>
<main>
	<aside aria-label="团队成员">
		<section class="mission">
			<div class="label">团队目标</div>
			<svg viewBox="0 0 170 84" fill="none" aria-hidden="true">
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
		</section>
		<section class="panel">
			<div class="row heading"><h2>团队成员</h2><span class="count" id="size"></span></div>
			<div id="roster">
				<div id="members"></div>
				<details id="archive" hidden><summary id="archived"></summary><div id="departed"></div></details>
			</div>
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
				<button id="recent" aria-pressed="false" title="只显示最新一条匹配的消息">最新一条</button>
				<button id="focus" class="icon" aria-label="专注模式" aria-pressed="false" title="专注模式">
					<svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true">
						<path class="expand" d="M7 3H3v4m10-4h4v4M3 13v4h4m6 0h4v-4"/>
						<path class="shrink" d="M3 7h4V3m6 0v4h4M3 13h4v4m6 0v-4h4"/>
					</svg>
				</button>
			</div>
		</div>
		<section id="proposal" hidden><strong id="vote"></strong><div id="question" class="md"></div><small id="voters"></small></section>
		<div id="feed">
			<div id="log" role="log" tabindex="0" aria-label="白板记录"><p id="empty" hidden></p></div>
			<button id="latest" hidden>回到最新 ↓</button>
		</div>
		<form id="form">
			<div class="row compose">
				<textarea id="text" aria-label="发送到白板" aria-describedby="hint" placeholder="连接中" rows="1" maxlength="4000" disabled></textarea>
				<button class="send" id="send" type="submit" title="Enter 发送，Shift + Enter 换行" disabled>发送 ↑</button>
			</div>
			<p id="hint" hidden>消息会通知全员，@ 仅作提及。<span>Enter 发送 · Shift + Enter 换行</span></p>
			<p id="error" role="alert" hidden></p>
		</form>
	</section>
</main>
<dialog id="detail" aria-labelledby="name">
	<div class="row">
		<span class="face" aria-hidden="true"></span>
		<div><h2 id="name"></h2><span class="state" id="state"></span></div>
		<button id="close" class="icon" aria-label="关闭">×</button>
	</div>
	<dl id="facts"></dl>
	<div class="row">
		<button id="mention" class="send"></button>
		<button id="only">只看该成员</button>
	</div>
</dialog>
${scripts}
<script>
const $ = id => document.getElementById(id);
const states = { running: '工作中', idle: '空闲', sleeping: '休眠', killed: '已退出' };
const statuses = { active: '协作中', completed: '本轮已完成 · 可继续', waiting: '等待彭总指示', terminated: '已终止', offline: '连接中断，正在重试' };
const clock = new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
const roster = new Map();
const log = $('log'), detail = $('detail'), text = $('text');
const authorFilter = $('author');
let lastSeq = 0, matches = 0, query = '', sending = false;
let single = false, lastMatch, currentGoal, currentQuestion;
let mentionRegex = buildMentionRegex();

function buildMentionRegex() {
	const known = [...roster.keys(), '彭总', 'everyone', '全员', '所有人']
		.sort((a, b) => b.length - a.length)
		.map(name => name.replace(/[.*+?^$()|[\]\\{}]/g, '\\$&'));
	return new RegExp('(@(?:' + known.join('|') + '|[A-Za-z][A-Za-z0-9_-]*))', 'g');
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
					parent.append(index % 2 ? element('mark', '', part) : part);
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
	detail.dataset.state = member.state;
	detail.querySelector('.face').dataset.look = look;
	$('name').textContent = name;
	$('state').textContent = states[member.state];
	const facts = $('facts');
	facts.replaceChildren();
	function fact(label, value) {
		facts.append(element('dt', '', label), element('dd', '', value));
	}
	if (member.activity) fact('动态', member.activity);
	if (member.wakeAt) fact('唤醒时间', new Date(member.wakeAt).toLocaleString('zh-CN'));
	fact('来源', member.parent ? '@' + member.parent : '初始成员');
	fact('子成员', member.children);
	fact('白板已读至', '#' + member.offset);
	$('mention').hidden = member.state === 'killed' || text.disabled || sending;
	$('mention').disabled = text.value.length - (text.selectionEnd - text.selectionStart) + name.length + 2 > text.maxLength;
	$('mention').textContent = '@' + name;
	if (!detail.open) detail.showModal();
}

$('close').onclick = () => detail.close();
$('only').onclick = () => {
	authorFilter.value = $('name').textContent;
	detail.close();
	filterEntries();
};
$('mention').onclick = () => {
	detail.close();
	text.setRangeText($('mention').textContent + ' ', text.selectionStart, text.selectionEnd, 'end');
	text.focus();
	updateSend();
};

function updateRoster(members) {
	let changed = false;
	for (const member of members) {
		const { name, state, activity } = member;
		if (!roster.has(name)) {
			changed = true;
			const look = roster.size % 6;
			const button = element('button', 'row member');
			const label = element('span', '');
			label.append(element('strong', '', name), element('small', ''));
			button.append(face(look), label, element('span', 'state'));
			button.onclick = () => showMember(name);
			roster.set(name, { look, button });
			authorFilter.add(new Option(name, name));
		}
		const item = roster.get(name);
		const { button } = item;
		const group = state === 'killed' ? $('departed') : $('members');
		if (button.parentNode !== group) group.append(button);
		if (item.member?.state !== state) {
			button.dataset.state = state;
			button.lastChild.textContent = states[state];
		}
		if (item.member?.activity !== activity) button.querySelector('small').textContent = activity || '';
		item.member = member;
	}
	$('size').textContent = $('members').childElementCount;
	const archived = $('departed').childElementCount;
	$('archive').hidden = !archived;
	$('archived').textContent = '已退出 · ' + archived;
	if (changed) mentionRegex = buildMentionRegex();
	if (detail.open) showMember($('name').textContent);
}

function appendEntry({ seq, author, text, time }) {
	const row = element('article', author === '彭总' || author === 'Human' ? 'human' : author === 'System' ? 'system' : '');
	const authorInfo = roster.get(author);
	const icon = authorInfo ? face(authorInfo.look) : element('span', 'initial', author[0]);
	const body = element('div', '');
	const heading = element('div', 'row');
	const date = new Date(time);
	const timestamp = element('time', '', clock.format(date));
	timestamp.dateTime = date.toISOString();
	timestamp.title = date.toLocaleString('zh-CN');
	heading.append(element('strong', '', author), timestamp, element('span', 'count', '#' + seq));
	const message = element('div', 'md');
	markdown(message, text);
	body.append(heading, message);
	row.append(icon, body);
	row.dataset.author = author;
	row.dataset.search = (heading.textContent + ' ' + text).toLowerCase();
	applyFilter(row);
	log.append(row);
	lastSeq = seq;
}

function applyFilter(row) {
	row.hidden = (authorFilter.value !== '' && row.dataset.author !== authorFilter.value)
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
	$('send').disabled = text.disabled || sending || !text.value.trim();
}

function setStatus(status) {
	if ($('status').dataset.status === status) return;
	$('status').dataset.status = status;
	$('status').textContent = statuses[status];
	text.disabled = status === 'terminated' || status === 'offline';
	$('hint').hidden = text.disabled;
	text.placeholder = text.disabled ? statuses[status] : status === 'active' ? '写消息，支持 Markdown 和 @ 提及' : '发送消息，唤醒原团队继续协作';
	updateSend();
}

async function poll() {
	let more = false;
	try {
		const response = await fetch('state?after=' + lastSeq, { cache: 'no-store', signal: AbortSignal.timeout(15000) });
		if (!response.ok) throw new Error(response.statusText);
		const { goal, status, members, proposal, entries, latest } = await response.json();
		const follow = atBottom();
		setStatus(status);
		updateRoster(members);
		if (currentGoal !== goal) {
			markdown($('goal'), goal);
			currentGoal = goal;
		}
		$('proposal').hidden = !proposal;
		if (proposal) {
			const kind = proposal.kind === 'complete' ? '完成确认' : '决策提案';
			$('vote').textContent = kind + ' #' + proposal.id + ' · 第 ' + proposal.round + ' 轮 · ' + proposal.voted.length + '/' + proposal.total + ' 已投票';
			if (currentQuestion !== proposal.text) {
				markdown($('question'), proposal.text);
				currentQuestion = proposal.text;
			}
			$('voters').textContent = proposal.voted.join('、');
		}
		const previous = lastMatch;
		for (const entry of entries) appendEntry(entry);
		updateCount();
		if (single) {
			if (previous !== lastMatch) log.scrollTop = 0;
		} else if (follow) toBottom();
		more = entries.length && lastSeq < latest;
	} catch {
		setStatus('offline');
	}
	// Drain the backlog without overlapping requests or skipping a partial page.
	setTimeout(poll, more ? 0 : 1500);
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
			body: JSON.stringify({ text: text.value.trim() }), signal: AbortSignal.timeout(15000)
		});
		if (!response.ok) throw new Error('HTTP ' + response.status + ' ' + response.statusText);
		text.value = '';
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
