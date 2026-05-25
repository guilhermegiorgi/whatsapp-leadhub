import { describe, expect, test } from "bun:test";
import { expandBrazilPhoneDigits, expandJidLookupVariants } from "../lib/phone-format";

describe("phone-format", () => {
  test("556598024419 expands to 9th-digit mobile variant", () => {
    const extra = expandBrazilPhoneDigits("556598024419");
    expect(extra).toContain("5565998024419");
  });

  test("expandJidLookupVariants includes both BR formats for Campo Grande number", () => {
    const jids = expandJidLookupVariants("556598024419@s.whatsapp.net");
    expect(jids).toContain("556598024419@s.whatsapp.net");
    expect(jids).toContain("5565998024419@s.whatsapp.net");
  });
});
