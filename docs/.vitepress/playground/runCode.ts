import * as typedSchema from '@sanity-labs/typed-schema'

import {buildFormModel} from './formModel'
import {parseInput} from './hujson'
import {applyLifecycle, type Lifecycle} from './lifecycle'
import {type FormResult, type RunResult, type StudioResult} from './runResult'
import {studioCode} from './studioCode'

/**
 * Evaluates transpiled playground code and validates the JSON input against
 * its default export. Also builds the Form tab's form and the Studio tab's
 * code from the default export and the `form` export. Runs inside the run
 * worker (see runner.ts).
 */
export function runCode(
  js: string,
  json: string,
  lifecycle: Lifecycle,
): RunResult {
  const module: {exports: Record<string, unknown>} = {exports: {}}
  const require = (name: string) => {
    if (name === '@sanity-labs/typed-schema') return typedSchema
    throw new Error(
      `Only @sanity-labs/typed-schema can be imported in the playground, not "${name}"`,
    )
  }
  try {
    // oxlint-disable-next-line no-new-func -- evaluating the playground code is the point
    new Function('require', 'module', 'exports', js)(
      require,
      module,
      module.exports,
    )
  } catch (err) {
    return {status: 'error', message: errorMessage(err)}
  }

  const exported = module.exports.default
  if (!isSchema(exported)) return {status: 'no-schema'}

  // the Studio tab's code does not depend on the input
  const studio = buildStudio(exported, module.exports.form)
  const parsed = parseInput(json)
  if (!parsed.ok) {
    return {status: 'invalid-json', message: parsed.message, studio}
  }
  const input = parsed.value

  try {
    // partial() and committed() only apply to document schemas, as in the
    // type view
    const schema = isDocumentSchema(exported)
      ? applyLifecycle(exported, lifecycle, {
          // the precise schema types don't matter here, only the runtime
          // schema that parse receives
          partial: document => typedSchema.partial(document) as typeof document,
          committed: document =>
            typedSchema.committed(document) as unknown as typeof document,
        })
      : exported
    const result = typedSchema.parse(schema, input)
    const issues = result.ok ? [] : result.error.issues
    // the form shows the schema as exported: the lifecycle only changes
    // which issues it shows
    const form = buildForm(exported, module.exports.form, input, issues)
    return result.ok
      ? {
          status: 'ok',
          value: JSON.stringify(result.value, null, 2),
          form,
          studio,
        }
      : {
          status: 'fail',
          errors: issues.map(({path, code, message}) => ({
            path,
            code,
            message,
          })),
          form,
          studio,
        }
  } catch (err) {
    return {status: 'error', message: errorMessage(err)}
  }
}

function buildForm(
  schema: typedSchema.Schema,
  form: unknown,
  input: unknown,
  issues: typedSchema.ParseIssue[],
): FormResult {
  try {
    return {
      status: 'ok',
      model: buildFormModel(
        schema,
        typeof form === 'object' && form !== null ? form : undefined,
        input,
        issues,
      ),
    }
  } catch (err) {
    return {status: 'error', message: errorMessage(err)}
  }
}

function buildStudio(schema: typedSchema.Schema, form: unknown): StudioResult {
  if (!isDocumentSchema(schema)) return {status: 'not-document'}
  try {
    const types = typedSchema.toClassicSchema(
      schema,
      typeof form === 'object' && form !== null ? {form} : {},
    )
    return {status: 'ok', code: studioCode(types)}
  } catch (err) {
    return {status: 'error', message: errorMessage(err)}
  }
}

function isDocumentSchema(
  value: typedSchema.Schema,
): value is typedSchema.DocumentSchema {
  return value.typeName === 'document'
}

function isSchema(value: unknown): value is typedSchema.Schema {
  return typeof value === 'object' && value !== null && 'typeName' in value
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}
