import { Blob } from "node:buffer";

/** Node < 20 has no global File; browser upload code expects it in tests. */
if (typeof globalThis.File === "undefined") {
  globalThis.File = class File extends Blob {
    constructor(fileBits, fileName, options = {}) {
      super(fileBits, options);
      this.name = fileName;
      this.lastModified = options.lastModified ?? Date.now();
    }
  };
}
