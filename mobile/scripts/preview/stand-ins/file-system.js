// Files live in the page's sessionStorage: empty at the start, kept over a reload.
const join = (parts) => parts.map((part) => part?.uri ?? part).join("/");
const key = (uri) => `file:${uri}`;

class File {
  constructor(...parts) {
    this.uri = join(parts);
  }
  get exists() {
    return sessionStorage.getItem(key(this.uri)) !== null;
  }
  get size() {
    return this.textSync().length;
  }
  get name() {
    return this.uri.split("/").pop();
  }
  create() {}
  copy(target) {
    target.write(this.textSync());
  }
  move() {}
  // A photo has no location to take out here.
  open() {
    return { size: 0, close: () => {} };
  }
  write(text) {
    sessionStorage.setItem(key(this.uri), String(text));
  }
  delete() {
    sessionStorage.removeItem(key(this.uri));
  }
  textSync() {
    return sessionStorage.getItem(key(this.uri)) ?? "";
  }
  async text() {
    return this.textSync();
  }
}

class Directory {
  exists = false;
  constructor(...parts) {
    this.uri = join(parts);
  }
  create() {}
  delete() {}
  list() {
    return [];
  }
}

class UploadTask {
  constructor(file, url, options) {
    Object.assign(this, { file, url, options });
  }
  async uploadAsync() {
    const { status } = await fetch(this.url, { method: this.options.httpMethod, body: this.file.textSync() });
    return { status };
  }
}

module.exports = {
  File,
  Directory,
  Paths: { cache: new Directory("cache"), document: new Directory("document"), availableDiskSpace: 1e12 },
  UploadTask,
  UploadType: {},
  FileMode: {},
};
