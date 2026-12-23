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
  create() {}
  copy() {}
  move() {}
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

module.exports = {
  File,
  Directory,
  Paths: { cache: new Directory("cache"), document: new Directory("document"), availableDiskSpace: 1e12 },
  UploadType: {},
  FileMode: {},
};
