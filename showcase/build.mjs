#!/usr/bin/env node
// Builds morsel-showcase.html, one file that works on its own: the page, its pictures, and SETUP.md
// both as steps to read and as plain text for a coding agent.
//   node showcase/build.mjs           write it
//   node showcase/build.mjs --check   fail if it's out of date
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";

const REPO = "https://github.com/bramdonthackwell12-blip/morsel-app";
const DEMO = "https://bramdonthackwell12-blip.github.io/morsel-app/demo/";
const here = (path) => new URL(path, import.meta.url);
const text = (path) => readFileSync(here(path), "utf8").replaceAll("\r\n", "\n");
const setup = text("../SETUP.md");

const escape = (value) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const link = (href) => (/^(https?:|#)/.test(href) ? href : `${REPO}/blob/main/${href}`);
function inline(value) {
  const codes = [];
  return escape(value)
    .replace(/`([^`]+)`/g, (_, code) => `\u0000${codes.push(code) - 1}\u0000`)
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_, label, href) => `<a href="${link(href)}">${label}</a>`)
    .replace(/\*\*(YOU|AGENT):?\*\*/g, (_, who) => `<b class="who ${who.toLowerCase()}">${who === "YOU" ? "You" : "Agent"}</b>`)
    .replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>")
    .replace(/\u0000(\d+)\u0000/g, (_, index) => `<code>${codes[index]}</code>`);
}

// Only the Markdown SETUP.md uses: paragraphs, lists, tables and code blocks.
function markdown(source) {
  const lines = source.trim().split("\n");
  const html = [];
  const isBlock = (line) => /^(```|\||- |\d+\. )/.test(line);
  for (let i = 0; i < lines.length;) {
    const line = lines[i];
    if (!line.trim() || line === "---") i++;
    else if (line.startsWith("```")) {
      const code = [];
      for (i++; !lines[i].startsWith("```"); i++) code.push(lines[i]);
      i++;
      html.push(`<div class="code"><button type="button" class="copy">Copy</button><pre>${escape(code.join("\n"))}</pre></div>`);
    } else if (line.startsWith("|")) {
      const rows = [];
      for (; lines[i]?.startsWith("|"); i++) rows.push(lines[i].slice(1, -1).split("|").map((cell) => inline(cell.trim())));
      const [head, , ...body] = rows;
      const cells = (row, tag) => `<tr>${row.map((cell, at) => `<${tag}${tag === "td" && at ? ` data-label="${head[at]}"` : ""}>${cell}</${tag}>`).join("")}</tr>`;
      html.push(`<div class="scroll"><table>${head.some(Boolean) ? `<thead>${cells(head, "th")}</thead>` : ""}<tbody>${body.map((row) => cells(row, "td")).join("")}</tbody></table></div>`);
    } else if (/^(- |\d+\. )/.test(line)) {
      const tag = line.startsWith("- ") ? "ul" : "ol";
      const items = [];
      for (; lines[i] !== undefined && (/^(- |\d+\. )/.test(lines[i]) || /^ {2,}\S/.test(lines[i])); i++) {
        // An indented dash is a list inside this item.
        if (/^ +- /.test(lines[i])) items[items.length - 1].push(lines[i].trim().slice(2));
        else if (/^ /.test(lines[i])) items.at(-1).push(`${items.at(-1).pop()} ${lines[i].trim()}`);
        else items.push([lines[i].trim().replace(/^(- |\d+\. )/, "")]);
      }
      const inside = (list) => (list.length ? `<ul>${list.map((item) => `<li>${inline(item)}</li>`).join("")}</ul>` : "");
      html.push(`<${tag}>${items.map(([item, ...list]) => `<li>${inline(item)}${inside(list)}</li>`).join("")}</${tag}>`);
    } else {
      const paragraph = [];
      for (; lines[i]?.trim() && !(paragraph.length && isBlock(lines[i])); i++) paragraph.push(lines[i].trim());
      const joined = paragraph.join(" ");
      html.push(`<p${joined.startsWith("**Check:**") ? ' class="check"' : ""}>${inline(joined)}</p>`);
    }
  }
  return html.join("\n");
}

const sections = setup.split(/^## /m).slice(1).map((part) => {
  const [title, ...body] = part.split("\n");
  return { title: title.trim(), body: body.join("\n").replace(/^---$/m, "") };
});
const section = (title) => markdown(sections.find((item) => item.title === title).body);
const steps = sections.filter((item) => /^\d+\. /.test(item.title)).map(({ title, body }) => {
  const [, number, name] = title.match(/^(\d+)\. (.*)/);
  const who = [...new Set([...body.matchAll(/\*\*(YOU|AGENT):?\*\*/g)].map((match) => match[1]))].map((id) => inline(`**${id}**`)).join("");
  return `<details class="step" id="step-${number}"><summary><span class="n">${number}</span><span class="name">${escape(name)}</span><span class="whos">${who}</span></summary><div class="body">${markdown(body)}<label class="done"><input type="checkbox" data-step="${number}"> This step is done</label></div></details>`;
}).join("\n");
// SETUP.md wraps the prompt to fit. The page wraps it itself.
const prompt = setup.match(/```text\n([\s\S]*?)```/)[1].trim().replace(/\n(?=[a-z])/g, " ");

const media = Object.fromEntries(readdirSync(here("media/")).sort().map((name) => {
  const type = name.endsWith(".mp4") ? "video/mp4" : "image/webp";
  return [name.replace(/\.\w+$/, ""), `data:${type};base64,${readFileSync(here(`media/${name}`)).toString("base64")}`];
}));

// The demo's meal reader without its types, so the page and the demo can't disagree.
const reader = stripTypeScriptTypes(text("../web/src/lib/demoReader.ts")).replace(/^export /gm, "").replace(/[ \t]+$/gm, "").replace(/\n{3,}/g, "\n\n").trim();

const fill = {
  REPO,
  DEMO,
  READER: reader,
  PROMPT: escape(prompt),
  NEEDS: section("What you need"),
  STEPS: steps,
  TROUBLE: section("When something's wrong"),
  SETUP_MARKDOWN: setup.replaceAll("</script", "<\\/script"),
  MEDIA: JSON.stringify(media),
};
let page = text("template.html").replace(/\{\{(\w+)\}\}/g, (_, name) => fill[name] ?? `MISSING ${name}`);
const guideEnds = page.slice(0, page.indexOf("<!-- end of the guide -->")).split("\n").length;
page = page.replace("LINES_TO_READ", String(guideEnds));

const out = here("../morsel-showcase.html");
if (process.argv.includes("--check")) {
  if (text("../morsel-showcase.html") !== page) {
    console.error("morsel-showcase.html is out of date. Run: node showcase/build.mjs");
    process.exit(1);
  }
  console.log("morsel-showcase.html is up to date");
} else {
  writeFileSync(out, page);
  console.log(`Wrote morsel-showcase.html, ${Math.round(page.length / 1024)} KB. The guide for agents ends on line ${guideEnds}`);
}
