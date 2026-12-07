const id = 'factory-repro'
export const reproDisabled = 'Factory repro is disabled: reporter commands are untrusted and no trusted bounded execution is available.'

export async function runFactoryRepro() {
  throw new Error(reproDisabled)
}

export async function registerFactoryRepro(ctx) {
  await ctx.command.transform((editor) => editor.add({
    name: id,
    description: 'Unavailable: automated reproduction requires trusted bounded execution.',
    execute: runFactoryRepro,
  }))
}
