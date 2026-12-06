import { describe, expect, it } from "vitest";
import { FilesystemError, filesystemError } from "../src/filesystem-error.js";

const errno = (code: string) => Object.assign(new Error(code), { code });

describe("filesystemError", () => {
  it.each([
    ["ELOOP", 403, "PATH_UNSAFE", "Symlinks and invalid path ancestors are not allowed in workspace mode."],
    ["ENOTDIR", 403, "PATH_UNSAFE", "Symlinks and invalid path ancestors are not allowed in workspace mode."],
    ["EACCES", 403, "PERMISSION_DENIED", "Filesystem permission denied."],
    ["EPERM", 403, "PERMISSION_DENIED", "Filesystem permission denied."],
    ["ENOENT", 404, "NOT_FOUND", "File or directory was not found."],
    ["EBUSY", 500, "FILESYSTEM_ERROR", "Filesystem operation failed."]
  ])("maps %s to %i %s", (code, statusCode, errorCode, message) => {
    const mapped = filesystemError(errno(code));
    expect(mapped).toBeInstanceOf(FilesystemError);
    expect(mapped).toMatchObject({ statusCode, code: errorCode, message });
  });

  it("returns an existing FilesystemError unchanged", () => {
    const original = new FilesystemError("Path is outside the workspace.", 403, "PATH_OUTSIDE_ROOT");
    expect(filesystemError(original)).toBe(original);
  });

  it.each([
    ["null", null],
    ["undefined", undefined],
    ["a string", "ENOENT"],
    ["an error without a code", new Error("boom")]
  ])("maps %s to the generic 500 error without throwing", (_label, value) => {
    expect(filesystemError(value)).toMatchObject({
      statusCode: 500,
      code: "FILESYSTEM_ERROR",
      message: "Filesystem operation failed."
    });
  });
});
