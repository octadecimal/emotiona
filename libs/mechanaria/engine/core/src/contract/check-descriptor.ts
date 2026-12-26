import {
  moduleDescriptorSchema,
  systemDescriptorSchema,
  type ModuleDescriptor,
  type Offer,
  type Setting,
  type SystemDescriptor,
} from "./descriptor.ts";
import { check, type Checked, type Problem } from "./problem.ts";
import { fitsType, type Fields } from "./values.ts";

/** Checks a module's descriptor by itself, without the systems it uses. */
export function checkModuleDescriptor(
  json: unknown,
): Checked<ModuleDescriptor> {
  return check(moduleDescriptorSchema, json, (descriptor) => [
    ...finishProblems(descriptor),
    ...settingProblems(descriptor),
    ...referenceProblems(descriptor),
    ...templateProblems(descriptor),
    ...Object.entries(descriptor.fields).flatMap(([name, field]) =>
      fieldProblems(name, field, `fields/${name}`),
    ),
  ]);
}

export function checkSystemDescriptor(
  json: unknown,
): Checked<SystemDescriptor> {
  return check(systemDescriptorSchema, json, finishProblems);
}

/** What is wrong with a field by itself, wherever it is declared. */
export function fieldProblems(
  name: string,
  { type, start }: Fields[string],
  at: string,
): Problem[] {
  const problems: Problem[] = [];
  if (!fitsType(type, start)) {
    const message = `This is not of the type ${type}.`;
    problems.push({ rule: 2, at: `${at}/start`, message });
  }
  const [first = ""] = name.split(".");
  if (first === "event" || first === "claimed") {
    const message = `"${first}" already means something else in a path.`;
    problems.push({ rule: 5, at, message });
  }
  return problems;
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
  if (setting.type === "money") {
    return fitsType("money", value)
      ? undefined
      : "Whole minor units are needed, as a string of digits.";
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
