// Copies the methods and accessors of a mixin class onto another class's
// prototype. Descriptors are copied as-is, so the methods stay non-enumerable
// and `this` behaves exactly as if they had been declared on the target class.
export function installMixin(target, Source) {
  for (const key of Reflect.ownKeys(Source.prototype)) {
    if (key === "constructor") continue;
    if (Object.prototype.hasOwnProperty.call(target, key)) throw new Error(`Duplicate mixin member: ${String(key)}`);
    Object.defineProperty(target, key, Object.getOwnPropertyDescriptor(Source.prototype, key));
  }
}
