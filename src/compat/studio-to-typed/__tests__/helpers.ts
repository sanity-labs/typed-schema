// oxlint-disable-next-line import/no-nodejs-modules -- the generated code is type-checked against src/
import {fileURLToPath} from 'node:url'

import ts from 'typescript-6'

import {isDocumentSchema} from '../../../asserters'
import {type DocumentSchema} from '../../../defs'
import * as typedSchema from '../../../index'
import {printRule} from '../code'
import {recordValidation} from '../recordValidation'

const transpileOptions: ts.CompilerOptions = {
  module: ts.ModuleKind.CommonJS,
  target: ts.ScriptTarget.ES2022,
}

/** Runs generated module source, with the package resolved to src/ */
export function evaluate(code: string): Record<string, any> {
  const js = ts.transpileModule(code, {
    compilerOptions: transpileOptions,
  }).outputText
  const module: {exports: Record<string, any>} = {exports: {}}
  const require = (name: string) => {
    if (name === '@sanity-labs/typed-schema') return typedSchema
    throw new Error(`Unexpected import of ${name}`)
  }
  // oxlint-disable-next-line no-new-func -- running the generated code is the point
  new Function('require', 'module', 'exports', js)(
    require,
    module,
    module.exports,
  )
  return module.exports
}

/** A generated module's const for the document type `name`, and its form */
export function generatedDocument(
  module: Record<string, any>,
  name: string,
): {schema: DocumentSchema; form: any} {
  const constName = Object.keys(module).find(
    key =>
      isDocumentSchema(module[key]) &&
      (module[key].shape._type as {value?: unknown}).value === name,
  )!
  return {
    schema: module[constName],
    form: module[`${constName[0]!.toLowerCase()}${constName.slice(1)}Form`],
  }
}

const INDEX = fileURLToPath(new URL('../../../index.ts', import.meta.url))

// Studio's `Rule`, which generated validation is typed with, from the types
// package `sanity` re-exports it from
const SANITY_TYPES = fileURLToPath(
  import.meta.resolve('@sanity/types').replace(/\.js$/, '.d.ts'),
)

/**
 * Type errors in generated modules, checked with TypeScript 6 against src/.
 * One program for all of them, since creating it is the slow part.
 */
export function typeErrors(modules: {[fileName: string]: string}): string[] {
  const options: ts.CompilerOptions = {
    strict: true,
    noEmit: true,
    skipLibCheck: true,
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    lib: ['lib.es2023.d.ts'],
    types: [],
    paths: {'@sanity-labs/typed-schema': [INDEX], sanity: [SANITY_TYPES]},
  }
  const files = new Map(
    Object.entries(modules).map(([name, code]) => [`/generated/${name}`, code]),
  )
  const host = ts.createCompilerHost(options)
  const {getSourceFile, fileExists, readFile} = host
  host.getSourceFile = (fileName, languageVersion, ...rest) => {
    const code = files.get(fileName)
    return code === undefined
      ? getSourceFile(fileName, languageVersion, ...rest)
      : ts.createSourceFile(fileName, code, languageVersion)
  }
  host.fileExists = fileName => files.has(fileName) || fileExists(fileName)
  host.readFile = fileName => files.get(fileName) ?? readFile(fileName)
  const program = ts.createProgram([...files.keys()], options, host)
  return ts
    .getPreEmitDiagnostics(program)
    .filter(
      diagnostic => diagnostic.file && files.has(diagnostic.file.fileName),
    )
    .map(diagnostic => {
      const {line} = diagnostic.file!.getLineAndCharacterOfPosition(
        diagnostic.start!,
      )
      return `${diagnostic.file!.fileName}:${line + 1}: ${ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n')}`
    })
}

const LEVELS = ['warning', 'info', 'error']

/**
 * A function's source without whitespace or semicolons: the generated code is
 * transpiled before it runs, which changes how the functions in it are written
 */
function source(fn: unknown) {
  return String(fn).replaceAll(/[\s;]+/g, '')
}

/**
 * Studio schema definitions in a form that compares by value: a `validation`
 * becomes the rules it records, with plain rules split into single calls,
 * since `rule.required().min(1)` and `[rule.required(), rule.min(1)]` say the
 * same, and other functions become their source without whitespace.
 */
export function comparable(definitions: unknown): unknown {
  return JSON.parse(
    JSON.stringify(definitions, (key, value: unknown) => {
      if (typeof value !== 'function') return value
      if (key !== 'validation') return source(value)
      const chains = recordValidation(value as (rule: unknown) => unknown)
      if (!chains) return source(value)
      return chains
        .flatMap(chain =>
          chain.some(call => LEVELS.includes(call.method))
            ? [printRule(chain)]
            : chain.map(call => printRule([call])),
        )
        .sort()
    }),
  )
}
