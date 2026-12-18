import { callCli } from "./helper.js";
import {
  normalizeIssueList,
  normalizePrList,
  normalizeIssueDetail,
  normalizePrDetail,
} from "./normalize.js";

function optionsOf(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}

function normalizeLimit(value) {
  const n =
    typeof value === "number"
      ? value
      : typeof value === "string" && value.trim() !== ""
        ? Number(value)
        : NaN;
  if (!Number.isFinite(n) || n <= 0) return 30;
  return Math.min(Math.max(Math.floor(n), 1), 100);
}

function normalizeRefNumber(value) {
  const n =
    typeof value === "number"
      ? value
      : typeof value === "string" && value.trim() !== ""
        ? Number(value)
        : NaN;
  return Number.isInteger(n) && n > 0 ? n : null;
}

function listCall(limit, options) {
  const opts = optionsOf(options);
  if (limit && typeof limit === "object" && !Array.isArray(limit)) {
    const merged = { ...limit, ...opts };
    return { limit: normalizeLimit(limit.limit ?? 30), options: merged };
  }
  return { limit: normalizeLimit(limit), options: opts };
}

export async function fetchIssueList(cwd, limit = 30, options = {}) {
  const parsed = listCall(limit, options);
  const r = await callCli(["issue", "list", "--limit", String(parsed.limit)], cwd, parsed.options);
  return r.ok ? normalizeIssueList(r.data) : r;
}

export async function fetchPrList(cwd, limit = 30, options = {}) {
  const parsed = listCall(limit, options);
  const r = await callCli(["pr", "list", "--limit", String(parsed.limit)], cwd, parsed.options);
  return r.ok ? normalizePrList(r.data) : r;
}

export async function fetchIssueDetail(cwd, number, options = {}) {
  const n = normalizeRefNumber(number);
  if (n === null) return { ok: false, error: "usage", message: "Invalid issue number." };
  const opts = optionsOf(options);
  const r = await callCli(["issue", "show", String(n)], cwd, opts);
  return r.ok ? normalizeIssueDetail(r.data, opts) : r;
}

export async function fetchPrDetail(cwd, number, options = {}) {
  const n = normalizeRefNumber(number);
  if (n === null) return { ok: false, error: "usage", message: "Invalid PR number." };
  const opts = optionsOf(options);
  const r = await callCli(["pr", "show", String(n)], cwd, opts);
  return r.ok ? normalizePrDetail(r.data, opts) : r;
}
