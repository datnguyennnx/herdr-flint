import { callCli } from "./helper.js";
import {
  normalizeIssueList,
  normalizePrList,
  normalizeIssueDetail,
  normalizePrDetail,
} from "./normalize.js";

export async function fetchIssueList(cwd, limit = 30) {
  const r = await callCli(["issue", "list", "--limit", String(limit)], cwd);
  return r.ok ? normalizeIssueList(r.data) : r;
}

export async function fetchPrList(cwd, limit = 30) {
  const r = await callCli(["pr", "list", "--limit", String(limit)], cwd);
  return r.ok ? normalizePrList(r.data) : r;
}

export async function fetchIssueDetail(cwd, number) {
  const r = await callCli(["issue", "show", String(number)], cwd);
  return r.ok ? normalizeIssueDetail(r.data) : r;
}

export async function fetchPrDetail(cwd, number) {
  const r = await callCli(["pr", "show", String(number)], cwd);
  return r.ok ? normalizePrDetail(r.data) : r;
}
