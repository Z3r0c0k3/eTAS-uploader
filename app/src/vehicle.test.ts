import { describe, expect, it } from "vitest";

import { isVehicleNumber, sanitizeVehicleNumber } from "./vehicle";

describe("차량번호 입력", () => {
  it("숫자 외 문자를 제거하고 4자리까지만 유지한다", () => {
    expect(sanitizeVehicleNumber("12가34-56")).toBe("1234");
  });

  it("정확히 숫자 4자리만 허용한다", () => {
    expect(isVehicleNumber("1234")).toBe(true);
    expect(isVehicleNumber("123")).toBe(false);
    expect(isVehicleNumber("1가23")).toBe(false);
  });
});
