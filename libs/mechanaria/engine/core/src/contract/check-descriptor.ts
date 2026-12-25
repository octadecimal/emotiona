import {
  moduleDescriptorSchema,
  systemDescriptorSchema,
  type ModuleDescriptor,
  type Offer,
  type Setting,
  type SystemDescriptor,
} from "./descriptor.ts";
import { check, type Checked, type Problem } from "./problem.ts";

/** Checks a module's descriptor by itself, without the systems it uses. */
export function checkModuleDescriptor(
  json: unknown,
): Checked<ModuleDescriptor> {
  return check(moduleDescriptorSchema, json, (descriptor) => [
    ...finishProblems(descriptor),
    ...settingProblems(descriptor),
    ...referenceProblems(descriptor),
    ...templateProblems(descriptor),
  ]);
}

export function checkSystemDescriptor(
  json: unknown,
): Checked<SystemDescriptor> {
  return check(systemDescriptorSchema, json, finishProblems);
}

function finishProblems({ triggers, events }: Offer): Problem[] {
  return Object.entries(triggers)
    .filter(([, { finishes }]) => !Object.hasOwn(events, finishes))
    .map(([name, { finishes }]) => ({
      rule: 1,
      at: `triggers/${name}/finishes`,
      message: `"${finishes}" is not one of its events.`,
    }));
}

function settingProblems({ settings }: ModuleDescriptor): Problem[] {
  return Object.entries(settings).flatMap(([name, setting]) => {
    const message = misfit(setting, setting.default);
    return message
      ? [{ rule: 2, at: `settings/${name}/default`, message }]
      : [];
  });
}

/** Why a value does not fit a setting, or undefined when it does. */
export function misfit(
  setting: Setting,
  value: string | number | boolean,
): string | undefined {
  if (setting.type === "number") {
    if (typeof value !== "number") return "A number is needed.";
    if (value < (setting.min ?? value)) return `The least is ${setting.min}.`;
    if (value > (setting.max ?? value)) return `The most is ${setting.max}.`;
    return undefined;
  }
  if (setting.type === "boolean") {
    return typeof value === "boolean" ? undefined : "True or false is needed.";
  }
  if (typeof value !== "string") return "Text is needed.";
  return setting.type === "choice" && !setting.options.includes(value)
    ? `"${value}" is not one of the options.`
    : undefined;
}

function referenceProblems({ references }: ModuleDescriptor): Problem[] {
  return Object.entries(references).flatMap(([name, reference]) => {
    if (reference.kind !== "element") {
      return name === "root"
        ? [
            {
              rule: 3,
              at: "references/root",
              message: "`root` is a scene element.",
            },
          ]
        : [];
    }
    if (name === "root") {
      return reference.part === undefined
        ? []
        : [
            {
              rule: 3,
              at: "references/root/part",
              message: "`root` has nothing above it to be a part of.",
            },
          ];
    }
    if (reference.part === undefined) {
      return [
        {
          rule: 3,
          at: `references/${name}`,
          message: "An element other than `root` names its default part.",
        },
      ];
    }
    return Object.hasOwn(references, "root")
      ? []
      : [
          {
            rule: 3,
            at: `references/${name}/part`,
            message: "There is no `root` for this to be a part of.",
          },
        ];
  });
}

function templateProblems({ template, references }: ModuleDescriptor) {
  return Object.keys(template.sounds)
    .filter((name) => references[name]?.kind !== "sound")
    .map((name): Problem => ({
      rule: 4,
      at: `template/sounds/${name}`,
      message: `There is no sound reference "${name}" to fill.`,
    }));
}
