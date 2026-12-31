import "fake-indexeddb/auto";
import { afterEach, expect, it, vi } from "vitest";
import { clearBackups, openBackup, saveWebBackup } from "./backup";

afterEach(async () => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  await clearBackups();
});

it("기기 달력 기준으로 같은 달의 다른 백업을 보존하고 다음 해 첫 백업 때 교체한다", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 11, 31, 23, 59));
  const first = await saveWebBackup(new Blob(["one"]), "first");
  const second = await saveWebBackup(new Blob(["two"]), "second");
  expect(first.backupId).toBe("2026-12-first");
  expect(await (await openBackup(first)).text()).toBe("one");
  expect(await (await openBackup(second)).text()).toBe("two");
  vi.setSystemTime(new Date(2027, 0, 1, 0, 1));
  const next = await saveWebBackup(new Blob(["new"]), "first");
  expect(next.backupId).toBe("2027-01-first");
  await expect(openBackup(first)).rejects.toThrow("백업");
  await expect(openBackup(second)).rejects.toThrow("백업");
  expect(await (await openBackup(next)).text()).toBe("new");
  await clearBackups();
  await expect(openBackup(next)).rejects.toThrow("백업");
});

it("로그아웃으로 이전 세션이 종료되면 보류 중인 백업이 다시 생성되지 않는다", async () => {
  const first = await saveWebBackup(new Blob(["one"]), "a");
  const controller = new AbortController();
  const saving = saveWebBackup(new Blob(["two"]), "a", controller.signal);
  controller.abort();
  await expect(saving).rejects.toMatchObject({ name: "AbortError" });
  expect(await (await openBackup(first)).text()).toBe("one");
  await expect(openBackup(first, controller.signal)).rejects.toMatchObject({ name: "AbortError" });
});

it("새 백업 저장이 중단돼도 이전 달의 백업은 남는다", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 10, 1));
  const first = await saveWebBackup(new Blob(["one"]), "first");
  vi.setSystemTime(new Date(2026, 11, 1));
  const remove = IDBObjectStore.prototype.delete;
  vi.spyOn(IDBObjectStore.prototype, "delete").mockImplementationOnce(function (this: IDBObjectStore, key) {
    const request = remove.call(this, key);
    this.transaction.abort();
    return request;
  });
  await expect(saveWebBackup(new Blob(["two"]), "next")).rejects.toThrow("저장 공간");
  expect(await (await openBackup(first)).text()).toBe("one");
});
