"use strict";

/* eslint-disable @typescript-eslint/no-require-imports */
const { on } = require("node:events");
const { Duplex, Readable } = require("node:stream");
// Only the parser is needed. The archive opener imports an optional S3 SDK.
const Parse = require("unzipper-core/lib/parse");

// ExcelJS 4.4 pauses the ZIP reader while parsing each worksheet. In 0.12.5
// the parser can emit "end" on writable finish with unread entries buffered.
// Consume entry events instead so the readable end follows the last entry.
exports.Parse = function parseWorkbook(options) {
  if (options?.forceStream !== true) throw new TypeError("Expected ExcelJS streaming mode");
  const parser = Parse();
  const entries = on(parser, "entry", { close: ["finish"] });
  async function* readEntries() {
    for await (const [entry] of entries) yield entry;
  }
  return Duplex.from({ writable: parser, readable: Readable.from(readEntries()) });
};
