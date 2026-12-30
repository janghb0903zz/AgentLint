// 연동 시트의 설정 생성기 · 기존 JSON 안전 병합기.
// DOM을 쓰지 않는 순수 함수만 둔다(브라우저와 node 테스트에서 함께 쓴다).
// 병합은 브라우저 안에서만 한다. 사용자의 설정 파일 내용은 서버로 보내지 않는다.

export const SERVER_KEY = "agentlint";

export const CONFIG_PATHS = Object.freeze({
  claude: {
    mac: "~/Library/Application Support/Claude/claude_desktop_config.json",
    win: "%APPDATA%\\Claude\\claude_desktop_config.json",
  },
  cursor: {
    mac: "~/.cursor/mcp.json",
    win: "%USERPROFILE%\\.cursor\\mcp.json",
  },
});

/** MCP URL. sid가 있으면 연결 확인용으로 ?sid= 를 붙인다. */
export function mcpUrl(origin, sid) {
  return sid ? `${origin}/mcp?sid=${encodeURIComponent(sid)}` : `${origin}/mcp`;
}

/** 도구별 mcpServers.agentlint 항목. Claude Desktop·기타(stdio)는 mcp-remote 브리지, Cursor는 원격 URL. */
export function serverEntry(tool, url) {
  if (tool === "cursor") return { url };
  return { command: "npx", args: ["-y", "mcp-remote", url] };
}

/** 문자열만 담은 배열은 한 줄로 접는다: ["-y", "mcp-remote", "…"] */
export function prettyJson(value) {
  return JSON.stringify(value, null, 2).replace(
    /\[\n\s+((?:"(?:[^"\\\n]|\\.)*",\n\s+)*"(?:[^"\\\n]|\\.)*")\n\s*\]/g,
    (_, items) => `[${items.split(/,\n\s+/).join(", ")}]`
  );
}

export function fullConfig(tool, url) {
  return prettyJson({ mcpServers: { [SERVER_KEY]: serverEntry(tool, url) } });
}

/** 기존 "mcpServers": { … } 안에 넣을 블록(바깥 중괄호 없이). */
export function snippetBlock(tool, url) {
  const lines = prettyJson({ [SERVER_KEY]: serverEntry(tool, url) }).split("\n");
  return lines
    .slice(1, -1)
    .map((l) => l.replace(/^ {2}/, ""))
    .join("\n");
}

/** Cursor MCP 설치 딥링크: config는 서버 항목 JSON의 base64. */
export function cursorDeepLink(url) {
  const config = btoa(JSON.stringify(serverEntry("cursor", url)));
  return `cursor://anysphere.cursor-deeplink/mcp/install?name=${SERVER_KEY}&config=${encodeURIComponent(config)}`;
}

/** Claude Code CLI 명령. 주소의 '?'가 셸 글롭으로 깨지지 않게 큰따옴표로 감싼다. */
export function cliCommand(url) {
  return `claude mcp add --transport http ${SERVER_KEY} "${url}"`;
}

// ---- JSON 병합기 ---------------------------------------------------------
export class MergeError extends Error {}

const SMART_DOUBLE = /[\u201C\u201D\u201E\u201F\u2033]/g;
const HAS_SMART_DOUBLE = /[\u201C\u201D\u201E\u201F\u2033]/;

// 문자열 밖에서만 주석과 닫는 괄호 앞 쉼표를 지운다.
function repairPass(src, fixes) {
  let out = "";
  let inStr = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (inStr) {
      out += c;
      if (c === "\\") {
        out += src[i + 1] ?? "";
        i++;
      } else if (c === '"') {
        inStr = false;
      }
      continue;
    }
    if (c === '"') {
      inStr = true;
      out += c;
      continue;
    }
    if (c === "/" && src[i + 1] === "/") {
      while (i < src.length && src[i] !== "\n") i++;
      out += "\n";
      fixes.add("주석 제거");
      continue;
    }
    if (c === "/" && src[i + 1] === "*") {
      const end = src.indexOf("*/", i + 2);
      i = end < 0 ? src.length : end + 1;
      fixes.add("주석 제거");
      continue;
    }
    if (c === ",") {
      let j = i + 1;
      while (j < src.length && /\s/.test(src[j])) j++;
      if (src[j] === "}" || src[j] === "]") {
        fixes.add("닫는 괄호 앞 쉼표 제거");
        continue;
      }
    }
    out += c;
  }
  return out;
}

/** 흔한 손편집 오류(둥근 따옴표, 주석, 끝 쉼표, 바깥 중괄호 누락)를 고친 사본을 만든다. */
export function repairJson(src) {
  const fixes = new Set();
  let s = src.replace(/^\uFEFF/, "");
  if (HAS_SMART_DOUBLE.test(s)) {
    s = s.replace(SMART_DOUBLE, '"');
    fixes.add("둥근 따옴표를 곧은 따옴표로 교체");
  }
  s = repairPass(repairPass(s, fixes), fixes).trim();
  if (s.startsWith('"')) {
    s = `{${s}}`;
    fixes.add("바깥 중괄호 보충");
  }
  return { text: s, fixes: [...fixes] };
}

function lineCol(text, pos) {
  const before = text.slice(0, pos);
  const line = before.split("\n").length;
  const col = pos - before.lastIndexOf("\n");
  return { line, col };
}

/** JSON.parse 오류를 사람이 고칠 수 있는 안내로 바꾼다. */
export function describeJsonError(text, err) {
  const m = String(err?.message ?? "");
  let where = "";
  const lc = m.match(/line (\d+) column (\d+)/);
  const pos = m.match(/position (\d+)/);
  if (lc) where = `${lc[1]}번째 줄 ${lc[2]}번째 글자 근처`;
  else if (pos) {
    const { line, col } = lineCol(text, Number(pos[1]));
    where = `${line}번째 줄 ${col}번째 글자 근처`;
  }
  const hints = [];
  if (/'[^'\n]*'\s*:/.test(text)) hints.push("이름과 값은 작은따옴표(')가 아니라 큰따옴표(\")로 감싸야 합니다.");
  const opens = (text.match(/[{[]/g) || []).length;
  const closes = (text.match(/[}\]]/g) || []).length;
  if (opens !== closes) hints.push("여는 괄호와 닫는 괄호의 수가 맞지 않습니다. 복사하다 일부가 빠지지 않았는지 확인하세요.");
  if (/"\s*\n\s*"/.test(text) || /}\s*\n\s*"/.test(text)) hints.push("항목과 항목 사이에 쉼표(,)가 빠졌을 수 있습니다.");
  return `JSON 형식 오류${where ? `: ${where}를 확인하세요.` : "입니다."}${hints.length ? " " + hints.join(" ") : ""}`;
}

/**
 * 기존 설정 텍스트에 agentlint 항목을 합친다. 다른 서버와 최상위 항목은 그대로 둔다.
 * 반환: { json, fixes[], kept[], replaced, empty }
 */
export function mergeConfig(existingText, tool, url) {
  const raw = String(existingText ?? "").replace(/^\uFEFF/, "").trim();
  let obj;
  let fixes = [];
  if (!raw) {
    obj = {};
  } else {
    try {
      obj = JSON.parse(raw);
    } catch (first) {
      const repaired = repairJson(raw);
      try {
        obj = JSON.parse(repaired.text);
        fixes = repaired.fixes;
      } catch {
        throw new MergeError(describeJsonError(raw, first));
      }
    }
  }
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) throw new MergeError("설정 파일의 맨 바깥은 { } 로 감싼 객체여야 합니다.");
  const servers = obj.mcpServers;
  if (servers !== undefined && (servers === null || typeof servers !== "object" || Array.isArray(servers))) {
    throw new MergeError('"mcpServers" 값이 { } 객체가 아닙니다. 이 부분을 먼저 고쳐 주세요.');
  }
  const kept = servers ? Object.keys(servers).filter((k) => k !== SERVER_KEY) : [];
  const replaced = Boolean(servers && Object.prototype.hasOwnProperty.call(servers, SERVER_KEY));
  const merged = { ...obj, mcpServers: { ...(servers ?? {}), [SERVER_KEY]: serverEntry(tool, url) } };
  return { json: prettyJson(merged), fixes, kept, replaced, empty: !raw };
}
