// One class in several files: `mix(Stage, CameraPart, PlanPart)` gives Stage
// the methods of each part.  Two parts may not have the same method (one would
// hide the other): that stops the 3D from starting at all, so it is seen at once.
export function mix(target, ...parts) {
  for (const part of parts) {
    for (const [name, method] of Object.entries(Object.getOwnPropertyDescriptors(part.prototype))) {
      if (name === "constructor") continue;
      if (Object.hasOwn(target.prototype, name)) throw new Error(`${part.name}.${name} is there already`);
      Object.defineProperty(target.prototype, name, method);
    }
  }
}
