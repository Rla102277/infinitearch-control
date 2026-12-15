import { describe, expect, it } from "vite-plus/test";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";

import { AssetCreateUrlResult, AttachmentCreateUploadUrlResult } from "./assets.ts";
import {
  FactoryMessageText,
  FactorySaveForemanThreadInput,
  FactoryRoster,
  FactoryRosterAddInput,
  FactoryRosterRemoveInput,
  FactorySaveSpecInput,
} from "./factory.ts";
import { ORCHESTRATION_V2_WS_METHODS } from "./orchestrationV2.ts";
import { WS_METHODS, WsRpcGroup } from "./rpc.ts";

const factoryStatusRpc = WsRpcGroup.requests.get(WS_METHODS.factoryStatus);
if (factoryStatusRpc === undefined) throw new Error("factory.status is not registered");
const decodeFactoryStatusPayload = Schema.decodeExit(factoryStatusRpc.payloadSchema);
const decodeFactoryStatusSuccess = Schema.decodeExit(factoryStatusRpc.successSchema);
const decodeFactoryRosterRemove = Schema.decodeExit(FactoryRosterRemoveInput);

describe("WebSocket RPC contracts", () => {
  it("returns raw factory status text or null", () => {
    expect(Exit.isSuccess(decodeFactoryStatusPayload({}))).toBe(true);
    expect(Exit.isSuccess(decodeFactoryStatusSuccess('{"schemaVersion":1}'))).toBe(true);
    expect(Exit.isSuccess(decodeFactoryStatusSuccess(null))).toBe(true);
  });

  it("caps what a factory action may send", () => {
    const pick = Schema.decodeUnknownExit(FactorySaveForemanThreadInput);
    const save = Schema.decodeUnknownExit(FactorySaveSpecInput);
    const saves = (text: string) => Exit.isSuccess(save({ project: "synthetic", text }));
    const thread = { environmentId: "synthetic-environment", threadId: "synthetic-thread" };
    expect(Exit.isSuccess(pick({ project: "synthetic", thread }))).toBe(true);
    expect(Exit.isSuccess(pick({ project: "synthetic", thread: null }))).toBe(true);
    expect(Exit.isSuccess(pick({ project: "synthetic", thread: { threadId: "x" } }))).toBe(false);
    for (const bad of [" ", "bad\0id", "x".repeat(101)]) {
      expect(
        Exit.isSuccess(pick({ project: "synthetic", thread: { ...thread, threadId: bad } })),
      ).toBe(false);
      expect(
        Exit.isSuccess(pick({ project: "synthetic", thread: { ...thread, environmentId: bad } })),
      ).toBe(false);
    }
    const message = Schema.decodeUnknownExit(FactoryMessageText);
    expect(Exit.isSuccess(message("x".repeat(4_000)))).toBe(true);
    expect(Exit.isSuccess(message("x".repeat(4_001)))).toBe(false);
    expect(Exit.isSuccess(message(" \n"))).toBe(false);
    expect(Exit.isSuccess(message("cut\0short"))).toBe(false);
    expect(saves("x".repeat(64 * 1024))).toBe(true);
    // Under the limit in characters, over it in bytes.
    expect(saves("界".repeat(22_000))).toBe(false);
  });

  it("validates roster input limits and the fixed role list", () => {
    const decode = Schema.decodeUnknownExit(FactoryRosterAddInput);
    const valid = {
      name: "QA",
      role: "QA",
      provider: "claudeAgent",
      model: "claude-opus-5-5",
    };

    expect(Exit.isSuccess(decode(valid))).toBe(true);
    expect(Exit.isFailure(decode({ ...valid, name: "   " }))).toBe(true);
    for (let codePoint = 0; codePoint <= 0x1f; codePoint += 1) {
      expect(
        Exit.isFailure(decode({ ...valid, name: `before${String.fromCharCode(codePoint)}after` })),
      ).toBe(true);
    }
    expect(Exit.isFailure(decode({ ...valid, name: "bad\u007fname" }))).toBe(true);
    expect(Exit.isFailure(decode({ ...valid, name: "x".repeat(61) }))).toBe(true);
    for (const provider of ["bad\0provider", "bad\nprovider", "bad\tprovider", "bad provider"]) {
      expect(Exit.isFailure(decode({ ...valid, provider }))).toBe(true);
    }
    expect(Exit.isFailure(decode({ ...valid, provider: "bad\u007fprovider" }))).toBe(true);
    expect(Exit.isFailure(decode({ ...valid, provider: "x".repeat(101) }))).toBe(true);
    for (const model of ["bad\0model", "bad\nmodel", "bad\tmodel", "bad model", "model[1]"]) {
      expect(Exit.isFailure(decode({ ...valid, model }))).toBe(true);
    }
    expect(Exit.isFailure(decode({ ...valid, model: "bad\u007fmodel" }))).toBe(true);
    expect(Exit.isFailure(decode({ ...valid, model: "x".repeat(101) }))).toBe(true);
    expect(Exit.isFailure(decode({ ...valid, role: "Designer" }))).toBe(true);
    expect(Exit.isSuccess(decode({ ...valid, provider: "", model: "" }))).toBe(true);
    expect(
      Exit.isSuccess(
        decode({
          ...valid,
          provider: "opencode-go",
          model: "gpt-6-luna",
        }),
      ),
    ).toBe(true);
    expect(
      Exit.isSuccess(
        decode({
          ...valid,
          provider: "acpRegistry_glm_agent",
          model: "vendor:model-v1",
        }),
      ),
    ).toBe(true);

    const decodeRoster = Schema.decodeUnknownExit(FactoryRoster);
    const seats = Array.from({ length: 40 }, (_, index) => ({
      ...valid,
      id: `seat-${index}`,
    }));
    expect(Exit.isSuccess(decodeRoster(seats))).toBe(true);
    expect(Exit.isFailure(decodeRoster([...seats, { ...valid, id: "seat-40" }]))).toBe(true);
    expect(
      Exit.isSuccess(
        decodeRoster([
          {
            id: "legacy-seat",
            name: "Legacy\nname",
            role: "Junior",
            provider: "old provider [retained]",
            model: "custom model [legacy]",
          },
        ]),
      ),
    ).toBe(true);
    expect(Exit.isFailure(decodeFactoryRosterRemove({ id: "seat\0id" }))).toBe(true);
  });

  it("registers the three saved-roster RPC methods", () => {
    for (const tag of [
      WS_METHODS.factoryRosterRead,
      WS_METHODS.factoryRosterAdd,
      WS_METHODS.factoryRosterRemove,
    ]) {
      expect(WsRpcGroup.requests.has(tag)).toBe(true);
    }
  });

  it("only accepts asset and upload URLs on their own server routes", () => {
    const decodeAsset = Schema.decodeUnknownExit(AssetCreateUrlResult);
    const decodeUpload = Schema.decodeUnknownExit(AttachmentCreateUploadUrlResult);
    const expiresAt = 10_000;

    expect(
      Exit.isSuccess(
        decodeAsset({ relativeUrl: "/api/assets/token.sig/my%20file.png", expiresAt }),
      ),
    ).toBe(true);
    expect(
      Exit.isSuccess(
        decodeUpload({
          relativeUrl: "/api/attachments/upload/token.sig",
          expiresAt,
          attachmentId: "attachment",
        }),
      ),
    ).toBe(true);

    for (const relativeUrl of [
      "data:text/plain,hello",
      "file:///tmp/document",
      "https://other.example/document",
      "//other.example/document",
      "/api/assets/token/../../../other",
    ]) {
      expect(Exit.isFailure(decodeAsset({ relativeUrl, expiresAt }))).toBe(true);
      expect(
        Exit.isFailure(decodeUpload({ relativeUrl, expiresAt, attachmentId: "attachment" })),
      ).toBe(true);
    }
  });

  it("rejects server-internal commands sent to dispatchCommand", () => {
    const dispatchCommand = WsRpcGroup.requests.get(ORCHESTRATION_V2_WS_METHODS.dispatchCommand);
    if (dispatchCommand === undefined) throw new Error("dispatchCommand is not registered");
    const decode = Schema.decodeUnknownExit(dispatchCommand.payloadSchema);

    expect(
      Exit.isFailure(
        decode({
          type: "checkpoint.rollback.fail",
          commandId: "forged-rollback-failure",
          threadId: "thread-1",
          requestId: "rollback-1",
          message: "Forged failure.",
        }),
      ),
    ).toBe(true);
    expect(
      Exit.isSuccess(
        decode({
          type: "checkpoint.rollback",
          commandId: "rollback-1",
          threadId: "thread-1",
          scopeId: "scope-1",
          checkpointId: "checkpoint-1",
        }),
      ),
    ).toBe(true);
  });

  it("lets the server pick a new worktree's folder", () => {
    const createWorktree = WsRpcGroup.requests.get(WS_METHODS.vcsCreateWorktree);
    if (createWorktree === undefined) throw new Error("vcs.createWorktree is not registered");
    const decode = Schema.decodeUnknownExit(createWorktree.payloadSchema);
    const request = { cwd: "/repo", refName: "main", newRefName: "feature/x" };

    expect(Exit.isSuccess(decode({ ...request, path: null }))).toBe(true);
    expect(Exit.isFailure(decode({ ...request, path: "/repo/.git/hooks" }))).toBe(true);
  });
});
