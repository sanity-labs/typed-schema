import {type Schema} from '../../defs'
import {type ToStudioSchemaOptions, toStudioSchema} from './toStudioSchema'

/**
 * @deprecated Use `toStudioSchema()` instead.
 */
export const toClassicSchema = toStudioSchema

/**
 * @deprecated Use `ToStudioSchemaOptions` instead.
 */
export type ToClassicSchemaOptions<S extends Schema = Schema> =
  ToStudioSchemaOptions<S>
