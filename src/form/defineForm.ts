import {type Schema} from '../defs'
import {type FormDef} from './types'

/**
 * Declares how a schema is presented in a form. Checked against the schema:
 * an entry for a field the schema doesn't have is a type error. Fields
 * without an entry are shown with their defaults, in schema order.
 */
export function defineForm<S extends Schema>(
  _schema: S,
  form: FormDef<S>,
): FormDef<S> {
  return form
}
