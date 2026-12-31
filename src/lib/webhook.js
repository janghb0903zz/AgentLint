// 웹훅 즉시 깨우기 엔진 (AI 비서 서버 HMAC-SHA256 JSON + Discord + Slack 자동 포맷 지원).
// SSRF 방지: HTTPS만 허용하고 localhost 및 사설 대역 IP를 차단한다.
import { SOURCE } from "./constants.js";
import { InputError } from "./guard.js";
import { listWebhooksRaw, updateWebhookDelivery } from "./workspace.js";

const PRIVATE_HOST_RE =
  /^(localhost|127\.\d+\.\d+\.\d+|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|169\.254\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+|0\.0\.0\.0|\[::1\])$/i;

export function validateWebhookUrl(raw) {
  const s = typeof raw === "string" ? raw.trim() : "";
  if (!s || s.length > 500) throw new InputError("INVALID_WEBHOOK_URL", "올바른 웹훅 주소(https://...)를 입력해 주세요.");
  let u;
  try {
    u = new URL(s);
  } catch {
    throw new InputError("INVALID_WEBHOOK_URL", "웹훅 주소 형식이 올바르지 않아요.");
  }
  if (u.protocol !== "https:") {
    throw new InputError("INVALID_WEBHOOK_URL", "보안을 위해 https:// 로 시작하는 주소만 등록할 수 있어요.");
  }
  const host = u.hostname.toLowerCase();
  if (PRIVATE_HOST_RE.test(host) || host.endsWith(".local") || host.endsWith(".internal")) {
    throw new InputError("INVALID_WEBHOOK_URL", "내부망이나 로컬 주소는 등록할 수 없어요.");
  }
  return u.toString();
}

export function detectWebhookKind(url, requested = "auto") {
  if (requested && requested !== "auto" && ["generic", "discord", "slack"].includes(requested)) return requested;
  const low = String(url || "").toLowerCase();
  if (low.includes("discord.com/api/webhooks/") || low.includes("discordapp.com/api/webhooks/")) return "discord";
  if (low.includes("hooks.slack.com/")) return "slack";
  return "generic";
}

export const WEBHOOK_KIND_LABEL = Object.freeze({
  generic: "AI 비서 서버",
  discord: "디스코드",
  slack: "슬랙",
});

export async function signWebhookPayload(secret, timestamp, bodyText) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(`${timestamp}.${bodyText}`));
  return "sha256=" + Array.from(new Uint8Array(sig), (b) => b.toString(16).padStart(2, "0")).join("");
}

const EVENT_HEADLINE = {
  "task.created": "새 부탁이 도착했어요",
  "task.revision_requested": "포탈 자동 검증 · 1회 보완 요청",
  "task.verified": "AI 비서 확인 및 검증 완료",
  "webhook.test": "계획 수첩 알림 연결 테스트",
};

export function formatWebhookPayload(kind, event, data) {
  const headline = EVENT_HEADLINE[event] || "계획 수첩 알림";
  const t = data.task;
  const titleLine = t ? `${headline}: ${t.title}` : headline;

  if (kind === "discord") {
    const color = event === "task.verified" ? 0x195432 : event === "task.revision_requested" ? 0xc27803 : 0x1d5e3a;
    const descLines = [];
    if (t?.instruction) descLines.push(`**부탁 내용**\n${t.instruction}`);
    if (data.revision_note) descLines.push(`**자동 검증 보완 지시**\n${data.revision_note.slice(0, 500)}`);
    if (t?.agent_report && event === "task.verified") descLines.push(`**AI 확인 결과**\n${t.agent_report.slice(0, 500)}`);
    if (data.verification?.issue_summary) descLines.push(`**자동 검증 요약**: ${data.verification.issue_summary}`);
    if (data.portal_url) descLines.push(`수첩 열기: ${data.portal_url}`);
    if (!descLines.length) descLines.push("내 계획 수첩 웹훅 알림이 정상적으로 연결되었습니다.");
    return {
      content: titleLine,
      embeds: [
        {
          title: t?.title || headline,
          description: descLines.join("\n\n").slice(0, 3800),
          color,
          footer: { text: SOURCE },
        },
      ],
    };
  }

  if (kind === "slack") {
    const parts = [`*${titleLine}*`];
    if (t?.instruction) parts.push(`• 부탁: ${t.instruction}`);
    if (data.revision_note) parts.push(`• 자동 검증 보완 지시: ${data.revision_note.slice(0, 400)}`);
    if (t?.agent_report && event === "task.verified") parts.push(`• 결과: ${t.agent_report.slice(0, 400)}`);
    if (data.verification?.issue_summary) parts.push(`• 검증: ${data.verification.issue_summary}`);
    if (data.portal_url) parts.push(`• 수첩 보기: ${data.portal_url}`);
    parts.push(`_${SOURCE}_`);
    return { text: parts.join("\n") };
  }

  // 표준 AI 비서 서버용 JSON 페이로드 (기계 파싱 최적화)
  return {
    event,
    workspace_code: data.workspace_code,
    task: t || null,
    verification: data.verification || null,
    revision_note: data.revision_note || "",
    portal_url: data.portal_url || "",
    inbox_url: data.inbox_url || "",
    fired_at: new Date().toISOString(),
    source: SOURCE,
  };
}

export async function deliverWebhook(hook, event, data, { fetchImpl = globalThis.fetch } = {}) {
  const kind = detectWebhookKind(hook.url, hook.kind);
  const payload = formatWebhookPayload(kind, event, data);
  const bodyText = JSON.stringify(payload);
  const timestamp = String(Math.floor(Date.now() / 1000));
  const headers = {
    "content-type": "application/json; charset=utf-8",
    "user-agent": "AgentLint-Webhook/1.0",
    "x-agentlint-event": event,
    "x-agentlint-timestamp": timestamp,
  };
  if (kind === "generic" && hook.secret) {
    headers["x-agentlint-signature"] = await signWebhookPayload(hook.secret, timestamp, bodyText);
  }

  const firedAt = new Date().toISOString();
  try {
    const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), 8000) : null;
    let res;
    try {
      res = await fetchImpl(hook.url, {
        method: "POST",
        headers,
        body: bodyText,
        signal: controller?.signal,
      });
    } finally {
      if (timer) clearTimeout(timer);
    }
    return {
      ok: res.ok,
      status: res.status,
      error: res.ok ? "" : `HTTP ${res.status}`,
      fired_at: firedAt,
    };
  } catch (e) {
    return {
      ok: false,
      status: 0,
      error: String(e?.message || "전송 실패").slice(0, 160),
      fired_at: firedAt,
    };
  }
}

export async function dispatchWorkspaceWebhooks(env, code, event, data, { fetchImpl = globalThis.fetch } = {}) {
  const hooks = (await listWebhooksRaw(env, code)).filter((h) => h.enabled);
  if (!hooks.length) return [];
  const results = await Promise.all(
    hooks.map(async (hook) => {
      const r = await deliverWebhook(hook, event, { ...data, workspace_code: code }, { fetchImpl });
      await updateWebhookDelivery(env, code, hook.id, r);
      return { id: hook.id, ...r };
    })
  );
  return results;
}
