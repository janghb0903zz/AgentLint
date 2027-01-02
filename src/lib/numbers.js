// 원천 숫자 노출 금지 가드.
// 응답 객체를 훑어 (1) 허용 경로 밖의 숫자 타입 값, (2) 허용 패턴 밖의 숫자 문자를 찾는다.
// 허용: issue_count.*(AgentLint가 센 이슈 건수, 원천 데이터 아님), 측정 주 라벨, 버전 문자열,
//       URL, 사용자 원문 조각(segments·plan_text), 브랜드 이름(사용자 입력/사전 표기 그대로).
// 모든 API·MCP 응답은 내보내기 전에 이 가드를 통과한다.

const ALLOWED_NUMBER_PATHS = [/^issue_count\.(warn|unverified)$/];
const SKIP_KEYS = new Set([
  "segments",
  "plan_text",
  "schema_version",
  "protocolVersion",
  "version",
  "data_week",
  "issue_summary",
  "report_url",
  "skill_md_url",
  "genrank_link",
  "source_url", // 비서가 답에 적은 출처 주소
  "mcp_endpoint",
  "brand",
  "name",
  "surface",
  "brand_key",
  "key",
]);
const WEEK_LABEL = /\b\d{4}-(?:W\d{2}|\d{2}-\d{2})\b/g; // 측정 주 라벨(2026-W52, 2026-12-27)은 허용

export function findNumberLeaks(value, { allowStrings = [] } = {}) {
  const leaks = [];
  const allow = [...allowStrings].filter(Boolean).sort((a, b) => b.length - a.length);
  const walk = (v, path) => {
    if (typeof v === "number") {
      if (!ALLOWED_NUMBER_PATHS.some((re) => re.test(path))) leaks.push({ path, kind: "number" });
      return;
    }
    if (typeof v === "string") {
      let s = v.replace(WEEK_LABEL, "");
      for (const a of allow) s = s.split(a).join("");
      if (/\d/.test(s)) leaks.push({ path, kind: "digit-in-string", sample: s.slice(0, 80) });
      return;
    }
    if (Array.isArray(v)) return v.forEach((x, i) => walk(x, `${path}[]`));
    if (v && typeof v === "object") {
      for (const [k, x] of Object.entries(v)) {
        if (SKIP_KEYS.has(k)) continue;
        walk(x, path ? `${path}.${k}` : k);
      }
    }
  };
  walk(value, "");
  return leaks;
}

export function assertNoSourceNumbers(value, opts) {
  const leaks = findNumberLeaks(value, opts);
  if (leaks.length) {
    const err = new Error(`number leak: ${leaks.map((l) => l.path).join(", ")}`);
    err.code = "NUMBER_LEAK";
    err.leaks = leaks;
    throw err;
  }
  return value;
}
