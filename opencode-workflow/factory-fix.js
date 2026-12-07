const id = 'factory-fix'
export const fixDisabled = 'Factory fix is disabled: no verified repro receipt binds the exact failing test.'

export async function runFactoryFix() {
  throw new Error(fixDisabled)
}

export async function registerFactoryFix(ctx) {
  await ctx.command.transform((editor) => editor.add({
    name: id,
    description: 'Unavailable: automated fix requires verified reproduction evidence.',
    execute: runFactoryFix,
  }))
}
