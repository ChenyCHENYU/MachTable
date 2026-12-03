import { expect, it, vi } from "vitest";
import { fetchRemotePage, snapshotQueryValue } from "../lib/remoteQuery";

it("detaches plain nested criteria without changing common transport value types", () => {
  const source = {
    filters: [{ ids: [1], missing: undefined }],
    submittedAt: new Date("2026-05-01"),
    params: new URLSearchParams({ group: "A" })
  };
  const snapshot = snapshotQueryValue(source);
  source.filters[0].ids.push(2);
  source.submittedAt.setUTCDate(2);

  expect(snapshot.filters).toEqual([{ ids: [1], missing: undefined }]);
  expect(snapshot.submittedAt).toEqual(new Date("2026-05-01"));
  expect(snapshot.params).toBe(source.params);
});

it("reuses the criteria snapshot and only accepts a validated final page", async () => {
  const params = { page: 3, pageSize: 2, query: { states: ["ready"] }, signal: new AbortController().signal };
  const response = { rows: [{ id: "last" }], total: 3, schema: "revision-2" };
  const request = vi.fn<(criteria: typeof params) => Promise<typeof response>>()
    .mockResolvedValueOnce({ rows: [], total: 3, schema: "revision-1" })
    .mockResolvedValueOnce(response);
  const accept = vi.fn();
  await fetchRemotePage(request, params, (row: { id: string }) => row.id, accept);

  expect(request.mock.calls.map(([request]) => request.page)).toEqual([3, 2]);
  expect(request.mock.lastCall?.[0].query).toBe(params.query);
  expect(accept).toHaveBeenCalledExactlyOnceWith({
    result: response, page: 2, rows: response.rows, pageRows: new Map([["last", response.rows[0]]]), total: 3
  });
});

it.each([
  { page: 1, rowCount: 1, total: 0 },
  { page: 1, rowCount: 3, total: 9 },
  { page: 2, rowCount: 2, total: 3 }
])("rejects impossible page counts before accepting any row", async ({ page, rowCount, total }) => {
  const rows = Array.from({ length: rowCount }, (_, index) => ({ id: String(index) }));
  const accept = vi.fn();
  const params = { page, pageSize: 2, signal: new AbortController().signal };
  await expect(fetchRemotePage(async () => ({ rows, total }), params, (row: { id: string }) => row.id, accept)).rejects.toThrow(RangeError);
  expect(accept).not.toHaveBeenCalled();
});

it("rejects a fractional total rather than silently changing the reported count", async () => {
  const params = { page: 1, pageSize: 2, signal: new AbortController().signal };
  await expect(fetchRemotePage(async () => ({ rows: [], total: 1.5 }), params, String, vi.fn())).rejects.toThrow(TypeError);
});
