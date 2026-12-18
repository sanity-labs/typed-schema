import {afterAll, describe, expect, test} from 'vitest'

import {toStudioSchema} from '../../typed-to-studio/toStudioSchema'
import {studioToTypedCode} from '../studioToTypedCode'
import {comparable, evaluate, generatedDocument, typeErrors} from './helpers'

type Loose = any

// every module generated here is type-checked at the end, in one program
const generated: {[name: string]: string} = {}

function convert(types: Loose[], {typecheck = true} = {}) {
  const code = studioToTypedCode(types)
  if (typecheck) {
    generated[`module${Object.keys(generated).length}.ts`] = code
  }
  return {code, module: evaluate(code)}
}

/**
 * Converts the types, and the first document back with its form: what Studio
 * would get from the generated code
 */
function roundTrip(types: Loose[]) {
  const {code, module} = convert(types)
  const {schema, form} = generatedDocument(module, types[0].name)
  return {code, module, studio: comparable(toStudioSchema(schema, {form}))}
}

const required = (rule: Loose) => rule.required()

/**
 * A function with the given source. Functions written in this file are
 * transformed before they run, which changes their source.
 */
function fn(source: string): Loose {
  // oxlint-disable-next-line no-new-func -- for a function with a known source
  return new Function(`return ${source}`)()
}

function doc(fields: Loose[], extra: Loose = {}) {
  return {type: 'document', name: 'doc', ...extra, fields}
}

afterAll(() => {
  expect(typeErrors(generated)).toEqual([])
})

describe('primitive fields', () => {
  test('map to their creators, and are optional unless required', () => {
    const types = [
      doc([
        {name: 'title', type: 'string', validation: required},
        {name: 'count', type: 'number'},
        {name: 'done', type: 'boolean'},
        {name: 'day', type: 'date'},
        {name: 'at', type: 'datetime'},
      ]),
    ]
    const {code, studio} = roundTrip(types)
    expect(code).toContain(`export const Doc = s.document({
  _type: s.literal('doc'),
  title: s.string(),
  count: s.optional(s.number()),
  done: s.optional(s.boolean()),
  day: s.optional(s.date()),
  at: s.optional(s.dateTime()),
})
export type Doc = s.Infer<typeof Doc>`)
    expect(studio).toEqual(comparable(types))
  })

  test('text is a multiline string', () => {
    const types = [doc([{name: 'body', type: 'text', rows: 5}])]
    const {code, studio} = roundTrip(types)
    expect(code).toContain('body: s.optional(s.string())')
    expect(code).toContain(
      'fields: {body: {multiline: true, studio: {rows: 5}}}',
    )
    expect(studio).toEqual(comparable(types))
  })

  test('url and email are strings that keep their Studio type', () => {
    const types = [
      doc([
        {name: 'site', type: 'url'},
        {name: 'mail', type: 'email', validation: required},
      ]),
    ]
    const {code, studio} = roundTrip(types)
    expect(code).toContain('site: s.optional(s.string())')
    expect(code).toContain('mail: s.string()')
    expect(code).toContain("site: {studio: {type: 'url'}}")
    expect(studio).toEqual(comparable(types))
  })
})

describe('validation', () => {
  test('number min, max, greaterThan, lessThan and integer become constraints', () => {
    const types = [
      doc([
        {
          name: 'rating',
          type: 'number',
          validation: (rule: Loose) => rule.required().min(0).max(5).integer(),
        },
        {
          name: 'ratio',
          type: 'number',
          validation: (rule: Loose) => rule.greaterThan(0).lessThan(1),
        },
      ]),
    ]
    const {code, studio} = roundTrip(types)
    expect(code).toContain('rating: s.number({min: 0, max: 5, step: 1})')
    expect(code).toContain('ratio: s.optional(s.number({gt: 0, lt: 1}))')
    expect(studio).toEqual(comparable(types))
  })

  test('rules with no counterpart are kept for Studio', () => {
    const types = [
      doc([
        {
          name: 'price',
          type: 'number',
          validation: (rule: Loose) => rule.min(0).precision(2),
        },
        {
          name: 'title',
          type: 'string',
          validation: (rule: Loose) => [
            rule.required().max(80),
            rule.regex(/^[A-Z]/).warning('Start with a capital'),
          ],
        },
      ]),
    ]
    const {code, studio} = roundTrip(types)
    expect(code).toContain('price: s.optional(s.number({min: 0}))')
    expect(code).toContain('title: s.string()')
    expect(code).toContain(
      'price: {studio: {validation: (rule: Rule) => rule.precision(2)}}',
    )
    expect(code).toContain(
      "validation: (rule: Rule) => [rule.max(80), rule.regex(/^[A-Z]/).warning('Start with a capital')]",
    )
    expect(studio).toEqual(comparable(types))
  })

  test('a required rule at warning level does not make the field required', () => {
    const {code} = convert([
      doc([
        {
          name: 'title',
          type: 'string',
          validation: (rule: Loose) => rule.required().warning(),
        },
      ]),
    ])
    expect(code).toContain('title: s.optional(s.string())')
    expect(code).toContain('(rule: Rule) => rule.required().warning()')
  })

  test('a required rule with a custom message makes the field required and is kept', () => {
    const {code} = convert([
      doc([
        {
          name: 'title',
          type: 'string',
          validation: (rule: Loose) => rule.required().error('Needs a title'),
        },
      ]),
    ])
    expect(code).toContain('title: s.string()')
    expect(code).toContain(
      "(rule: Rule) => rule.required().error('Needs a title')",
    )
  })

  test('validation that cannot be recorded is kept as it is, with a comment', () => {
    const {code} = convert(
      [
        doc([
          {
            name: 'slug',
            type: 'string',
            validation: (rule: Loose, context: Loose) =>
              context.document.title ? rule.required() : rule,
          },
        ]),
      ],
      // its parameters are not typed
      {typecheck: false},
    )
    expect(code).toContain(
      '// slug: its validation could not be read, so the field may be required',
    )
    expect(code).toContain('slug: s.optional(s.string())')
    expect(code).toContain('context.document.title ? rule.required() : rule')
  })

  test('validation on a named object type applies where it is used', () => {
    const types = [
      doc([{name: 'seo', type: 'seo'}]),
      {
        name: 'seo',
        type: 'object',
        fields: [{name: 'title', type: 'string'}],
        validation: (rule: Loose) => rule.custom(() => true),
      },
    ]
    const {code} = convert(types)
    expect(code).toContain(
      'seo: {studio: {validation: (rule: Rule) => rule.custom(() => true)}}',
    )
  })
})

describe('objects', () => {
  test('an inline object field is an object without a _type', () => {
    const types = [
      doc([
        {
          name: 'address',
          type: 'object',
          title: 'Address',
          fields: [
            {name: 'street', type: 'string', title: 'Street'},
            {name: 'city', type: 'string', validation: required},
          ],
        },
      ]),
    ]
    const {code, studio} = roundTrip(types)
    expect(code).toContain(`address: s.optional(s.object({
    street: s.optional(s.string()),
    city: s.string(),
  })),`)
    expect(code).toContain(
      "fields: {address: {title: 'Address', fields: {street: {title: 'Street'}}}}",
    )
    expect(studio).toEqual(comparable(types))
  })

  test('a named object type is a const with its name as _type', () => {
    const types = [
      doc([{name: 'seo', type: 'seo', title: 'Search', validation: required}]),
      {
        name: 'seo',
        type: 'object',
        title: 'SEO',
        description: 'For search engines',
        fieldsets: [{name: 'meta', title: 'Meta', options: {collapsed: true}}],
        fields: [
          {name: 'metaTitle', type: 'string', title: 'Title', fieldset: 'meta'},
        ],
      },
    ]
    const {code, studio} = roundTrip(types)
    expect(code).toContain(`export const Seo = s.object(
  {_type: s.literal('seo'), metaTitle: s.optional(s.string())},
  {title: 'SEO', description: 'For search engines'},
)`)
    expect(code).toContain(
      "export const Doc = s.document({_type: s.literal('doc'), seo: Seo})",
    )
    // the form of the type is given where it is used
    expect(code).toContain(`seo: {
      title: 'Search',
      fieldsets: [{name: 'meta', title: 'Meta', collapsed: true}],
      fields: {metaTitle: {title: 'Title', fieldset: 'meta'}},
    },`)
    expect(studio).toEqual(
      comparable([
        {
          ...types[0],
          // the type's title is an annotation on the const, which Studio
          // shows on the field
          fields: [{...types[0]!.fields[0], description: 'For search engines'}],
        },
        types[1],
      ]),
    )
  })

  test('a slug is an object that keeps its Studio type and options', () => {
    const types = [
      doc([
        {
          name: 'slug',
          type: 'slug',
          options: {source: 'title', maxLength: 96},
          validation: required,
        },
      ]),
    ]
    const {code, studio} = roundTrip(types)
    expect(code).toContain(
      "slug: s.object({_type: s.literal('slug'), current: s.string()})",
    )
    expect(code).toContain(
      "slug: {studio: {type: 'slug', options: {source: 'title', maxLength: 96}}}",
    )
    expect(studio).toEqual(comparable(types))
  })

  test('a recursive object type refers to itself through a getter', () => {
    const types = [
      doc([{name: 'root', type: 'node'}]),
      {
        name: 'node',
        type: 'object',
        fields: [
          {name: 'label', type: 'string'},
          {name: 'children', type: 'array', of: [{type: 'node'}]},
        ],
      },
    ]
    const {code, studio} = roundTrip(types)
    expect(code).toContain(`export const Node = s.object({
  _type: s.literal('node'),
  label: s.optional(s.string()),
  get children() {
    return s.optional(s.array(Node))
  },
})`)
    expect(studio).toEqual(comparable(types))
  })
})

describe('documents', () => {
  test('presentation goes in the form', () => {
    const types = [
      {
        type: 'document',
        name: 'article',
        title: 'Article',
        description: 'A news article',
        liveEdit: true,
        groups: [{name: 'content', title: 'Content', default: true}],
        fieldsets: [
          {
            name: 'dates',
            title: 'Dates',
            options: {columns: 2, collapsible: true},
          },
        ],
        preview: {
          select: {title: 'headline'},
          prepare: fn(`{
            prepare({title}) {
              return {title: title ?? 'Untitled'}
            },
          }.prepare`),
        },
        orderings: [
          {
            title: 'Headline',
            name: 'headline',
            by: [{field: 'headline', direction: 'asc'}],
          },
        ],
        fields: [
          {
            name: 'headline',
            type: 'string',
            group: 'content',
            hidden: fn('({document}) => !document?.published'),
            readOnly: true,
            initialValue: 'Untitled',
          },
          {name: 'published', type: 'datetime', fieldset: 'dates'},
        ],
      },
    ]
    const {code, studio} = roundTrip(types)
    expect(code).toContain(`export const articleForm = s.defineForm(Article, {
  title: 'Article',
  description: 'A news article',
  groups: [{name: 'content', title: 'Content', default: true}],
  fieldsets: [{name: 'dates', title: 'Dates', collapsible: true, columns: 2}],
  preview: {
    select: {title: 'headline'},
    prepare({title}) {
      return {title: title ?? 'Untitled'}
    },
  },
  liveEdit: true,
  fields: {
    headline: {
      hidden: ({document}) => !document?.published,
      readonly: true,
      group: 'content',
      initialValue: 'Untitled',
    },
    published: {fieldset: 'dates'},
  },
  studio: {
    orderings: [
      {
        title: 'Headline',
        name: 'headline',
        by: [{field: 'headline', direction: 'asc'}],
      },
    ],
  },
})`)
    expect(studio).toEqual(comparable(types))
  })

  test('document-level hidden, initial value and validation stay Studio properties', () => {
    const types = [
      doc([{name: 'title', type: 'string'}], {
        readOnly: fn('() => true'),
        initialValue: fn("() => ({title: 'New'})"),
        validation: fn('(rule) => rule.custom(() => true)'),
      }),
    ]
    const {code, studio} = roundTrip(types)
    expect(code).toContain(`studio: {
    readOnly: () => true,
    initialValue: () => ({title: 'New'}),
    validation: (rule: Rule) => rule.custom(() => true),
  },`)
    expect(studio).toEqual(comparable(types))
  })

  test('a function as initial value of a field is a Studio property', () => {
    const {code} = convert([
      doc([{name: 'at', type: 'datetime', initialValue: fn("() => 'now'")}]),
    ])
    expect(code).toContain("at: {studio: {initialValue: () => 'now'}}")
  })

  test('a document type as a field type is not converted', () => {
    const {code} = convert([
      doc([{name: 'other', type: 'other'}]),
      {type: 'document', name: 'other', fields: []},
    ])
    expect(code).toContain(
      `// other: a document type ("other") can't be a field type; use a reference`,
    )
  })
})

describe('arrays', () => {
  test('of primitives, with item title and sortable', () => {
    const types = [
      doc([
        {
          name: 'tags',
          type: 'array',
          of: [{type: 'string', title: 'Tag'}],
          options: {sortable: false, layout: 'tags'},
        },
        {
          name: 'mixed',
          type: 'array',
          of: [{type: 'string'}, {type: 'number'}],
        },
      ]),
    ]
    const {code} = roundTrip(types)
    expect(code).toContain('tags: s.optional(s.array(s.string()))')
    expect(code).toContain(`tags: {
      draggable: false,
      item: {title: 'Tag'},
      studio: {options: {layout: 'tags'}},
    },`)
    expect(code).toContain(
      'mixed: s.optional(s.array(s.union([s.string(), s.number()])))',
    )
  })

  test('of one inline object without a name', () => {
    const types = [
      doc([
        {
          name: 'links',
          type: 'array',
          of: [
            {
              type: 'object',
              title: 'Link',
              fields: [{name: 'url', type: 'url', title: 'URL'}],
            },
          ],
        },
      ]),
    ]
    const {code, studio} = roundTrip(types)
    expect(code).toContain(
      'links: s.optional(s.array(s.object({url: s.optional(s.string())})))',
    )
    expect(code).toContain(`item: {
        title: 'Link',
        fields: {url: {title: 'URL', studio: {type: 'url'}}},
      },`)
    expect(studio).toEqual(comparable(types))
  })

  test('of several members is an array of a union, with a form per member', () => {
    const types = [
      doc([
        {
          name: 'content',
          type: 'array',
          of: [
            {type: 'quote', title: 'Quote'},
            {
              type: 'object',
              name: 'video',
              title: 'Video',
              fields: [{name: 'url', type: 'url'}],
            },
          ],
        },
      ]),
      {
        name: 'quote',
        type: 'object',
        fields: [{name: 'text', type: 'text'}],
      },
    ]
    const {code, studio} = roundTrip(types)
    expect(code).toContain(`content: s.optional(s.array(s.union([
    Quote,
    s.object({_type: s.literal('video'), url: s.optional(s.string())}),
  ]))),`)
    expect(code).toContain(`items: {
        quote: {title: 'Quote', fields: {text: {multiline: true}}},
        video: {title: 'Video', fields: {url: {studio: {type: 'url'}}}},
      },`)
    // the named inline member becomes a named top-level type
    const [document, quote, video] = studio as Loose[]
    expect([document, quote]).toEqual(
      comparable([
        doc([
          {
            ...types[0]!.fields[0],
            of: [
              {type: 'quote', title: 'Quote'},
              {type: 'video', title: 'Video'},
            ],
          },
        ]),
        types[1],
      ]),
    )
    expect(video).toEqual(
      comparable({...types[0]!.fields[0].of[1], title: undefined}),
    )
  })

  test('of objects and primitives keeps the objects', () => {
    const {code} = convert([
      doc([
        {
          name: 'odd',
          type: 'array',
          of: [{type: 'string'}, {type: 'object', name: 'x', fields: []}],
        },
      ]),
    ])
    expect(code).toContain(
      '// odd: an array of both objects and primitive values is not allowed; the primitive members are left out',
    )
    expect(code).toContain(
      "odd: s.optional(s.array(s.object({_type: s.literal('x')})))",
    )
  })

  test('the form of a field of a named type wins over the type', () => {
    const {code} = convert([
      doc([
        {
          name: 'tags',
          type: 'tagList',
          title: 'Labels',
          options: {layout: 'grid'},
        },
      ]),
      {
        name: 'tagList',
        type: 'array',
        title: 'Tags',
        options: {layout: 'tags'},
        of: [{type: 'string'}],
      },
    ])
    expect(code).toContain(
      "tags: {title: 'Labels', studio: {options: {layout: 'grid'}}}",
    )
  })

  test('a named array type is a const', () => {
    const types = [
      doc([{name: 'tags', type: 'tagList'}]),
      {name: 'tagList', type: 'array', title: 'Tags', of: [{type: 'string'}]},
    ]
    const {code} = convert(types)
    expect(code).toContain('export const TagList = s.array(s.string())')
    expect(code).toContain('tags: s.optional(TagList)')
    expect(code).toContain("tags: {title: 'Tags'}")
  })
})

describe('references', () => {
  test('point to the document consts, or to stubs for types not given', () => {
    const types = [
      doc([
        {name: 'author', type: 'reference', to: {type: 'person'}},
        {
          name: 'related',
          type: 'array',
          of: [
            {
              type: 'reference',
              to: [{type: 'person'}, {type: 'company'}],
              options: {disableNew: true},
            },
          ],
        },
      ]),
      {
        type: 'document',
        name: 'person',
        fields: [{name: 'name', type: 'string'}],
      },
    ]
    const {code, studio} = roundTrip(types)
    expect(code)
      .toContain(`// "company" is not among the converted types: a stub for references to it
export const Company = s.document({_type: s.literal('company')})`)
    expect(code).toContain('author: s.optional(s.reference(Person))')
    expect(code).toContain(
      'related: s.optional(s.array(s.reference(s.union([Person, Company]))))',
    )
    expect(studio).toEqual(
      comparable([
        doc([
          types[0]!.fields[0],
          {
            ...types[0]!.fields[1],
            of: [
              {type: 'reference', to: [{type: 'person'}, {type: 'company'}]},
            ],
          },
        ]),
      ]),
    )
    // a form can't give a reference member options
    expect(code).toContain(
      `// related: array member of type "reference": its form is not converted, a form can't describe it yet`,
    )
  })

  test('a reference options and weak are Studio properties', () => {
    const types = [
      doc([
        {
          name: 'author',
          type: 'reference',
          weak: true,
          to: [{type: 'person'}],
          options: {filter: 'role == "author"'},
        },
      ]),
      {type: 'document', name: 'person', fields: []},
    ]
    const {code} = convert(types)
    expect(code).toContain(
      `author: {studio: {weak: true, options: {filter: 'role == "author"'}}}`,
    )
  })

  test('documents that refer to each other', () => {
    const types = [
      {
        type: 'document',
        name: 'person',
        fields: [{name: 'employer', type: 'reference', to: {type: 'company'}}],
      },
      {
        type: 'document',
        name: 'company',
        fields: [
          {name: 'ceo', type: 'reference', to: {type: 'person'}},
          {name: 'parent', type: 'reference', to: {type: 'company'}},
        ],
      },
    ]
    const {code, module} = convert(types)
    expect(code).toContain(`export const Company = s.document({
  _type: s.literal('company'),
  get ceo() {
    return s.optional(s.reference(Person))
  },
  get parent() {
    return s.optional(s.reference(Company))
  },
})`)
    expect(comparable(toStudioSchema(module.Company))).toEqual(
      comparable([types[1]]),
    )
  })

  test('a reference to an object type is not converted', () => {
    const {code} = convert([
      doc([{name: 'x', type: 'reference', to: {type: 'thing'}}]),
      {type: 'object', name: 'thing', fields: []},
    ])
    expect(code).toContain(
      '// x: reference target "thing" is not converted: a reference can only point to documents',
    )
    expect(code).not.toMatch(/x: s\./)
  })
})

describe('assets and geopoints', () => {
  test('image and file fields, with their options and subfield titles', () => {
    const types = [
      doc([
        {
          name: 'photo',
          type: 'image',
          options: {hotspot: true},
          fields: [
            {
              name: 'alt',
              type: 'string',
              title: 'Alternative text',
              validation: required,
            },
          ],
        },
        {name: 'attachment', type: 'file', fields: []},
        {name: 'location', type: 'geopoint'},
      ]),
    ]
    const {code, studio} = roundTrip(types)
    expect(code).toContain(
      "photo: s.optional(s.image({alt: s.string({title: 'Alternative text'})}))",
    )
    expect(code).toContain('attachment: s.optional(s.file())')
    expect(code).toContain('location: s.optional(s.geopoint())')
    expect(code).toContain('photo: {studio: {options: {hotspot: true}}}')
    expect(studio).toEqual(comparable(types))
  })

  test('a subfield form that has no place is reported', () => {
    const {code} = convert([
      doc([
        {
          name: 'photo',
          type: 'image',
          fields: [{name: 'caption', type: 'text'}],
        },
      ]),
    ])
    expect(code).toContain(
      `// photo: the form of image field "caption" is not converted: a form can't describe the fields of an image yet`,
    )
  })

  test('a named image type is a const, with a comment on its _type', () => {
    const {code} = convert([
      doc([{name: 'photo', type: 'mainImage'}]),
      {name: 'mainImage', type: 'image', fields: []},
    ])
    expect(code)
      .toContain(`// Studio stores "mainImage" values with _type "mainImage", the typed image with _type "image"
export const MainImage = s.image()`)
  })
})

describe('lists of options', () => {
  test('are enums, with titles in the form', () => {
    const types = [
      doc([
        {
          name: 'status',
          type: 'string',
          options: {
            list: [
              {title: 'Draft', value: 'draft'},
              {title: 'published', value: 'published'},
            ],
            layout: 'radio',
          },
          validation: required,
        },
        {
          name: 'size',
          type: 'number',
          options: {
            list: [
              {title: 'Small', value: 1},
              {title: '2', value: 2},
            ],
          },
        },
      ]),
    ]
    const {code, studio} = roundTrip(types)
    expect(code).toContain("status: s.enum(['draft', 'published'])")
    expect(code).toContain("size: s.optional(s.enum({'1': 1, '2': 2}))")
    expect(code).toContain(
      "status: {layout: 'radio', types: {draft: {title: 'Draft'}}},",
    )
    expect(code).toContain("size: {types: {'1': {title: 'Small'}}}")
    expect(studio).toEqual(comparable(types))
  })

  test('of plain values, of one value, and with a choice for no value', () => {
    const {code} = convert([
      doc([
        {name: 'color', type: 'string', options: {list: ['red', 'green']}},
        {name: 'kind', type: 'string', options: {list: ['only']}},
        {
          name: 'answer',
          type: 'string',
          options: {
            list: [{title: 'Unanswered', value: undefined}, 'yes', 'no', true],
          },
        },
      ]),
    ])
    // as toStudioSchema() writes a union of literals
    expect(code).toContain(
      "color: s.optional(s.union([s.literal('red'), s.literal('green')]))",
    )
    expect(code).toContain("kind: s.optional(s.literal('only'))")
    expect(code).toContain("answer: s.optional(s.enum(['yes', 'no']))")
    expect(code).toContain("answer: {none: {title: 'Unanswered'}}")
    expect(code).toContain(
      '// answer: list values that are not strings or numbers are left out',
    )
  })

  test('of an array member are a union of literals', () => {
    const {code} = convert([
      doc([
        {
          name: 'sizes',
          type: 'array',
          of: [
            {
              type: 'number',
              options: {
                list: [
                  {title: 'Small', value: 1},
                  {title: 'Large', value: 2},
                ],
              },
            },
          ],
        },
      ]),
    ])
    expect(code).toContain(
      'sizes: s.optional(s.array(s.union([s.literal(1), s.literal(2)]))),',
    )
  })

  test('on a text field keep the Studio type', () => {
    const {code} = convert([
      doc([{name: 'note', type: 'text', options: {list: ['a', 'b']}}]),
    ])
    expect(code).toContain(
      "note: s.optional(s.union([s.literal('a'), s.literal('b')]))",
    )
    expect(code).toContain("note: {studio: {type: 'text'}}")
  })
})

describe('Portable Text', () => {
  const blockContent = {
    name: 'blockContent',
    type: 'array',
    of: [
      {
        type: 'block',
        styles: [
          {title: 'Normal', value: 'normal'},
          {title: 'H2', value: 'h2'},
        ],
        lists: [{title: 'Bullet', value: 'bullet'}],
        marks: {
          decorators: [
            {title: 'Strong', value: 'strong'},
            {title: 'Emphasis', value: 'em'},
          ],
          annotations: [
            {
              name: 'link',
              type: 'object',
              fields: [{name: 'href', type: 'url'}],
            },
          ],
        },
        of: [{type: 'mention'}],
      },
      {type: 'image'},
    ],
  }

  test('a block maps its styles, lists, decorators, annotations and inline types', () => {
    const {code} = convert([
      doc([{name: 'body', type: 'blockContent'}]),
      blockContent,
      {
        name: 'mention',
        type: 'object',
        fields: [{name: 'who', type: 'string'}],
      },
    ])
    expect(code).toContain(`export const BlockContent = s.portableText({
  block: s.block({
    style: s.union([s.literal('normal'), s.literal('h2')]),
    list: s.literal('bullet'),
    decorator: s.union([s.literal('strong'), s.literal('em')]),
    annotation: s.object({
      _type: s.literal('link'),
      href: s.optional(s.string()),
    }),
    inline: Mention,
  }),
  element: s.image(),
})`)
    expect(code).toContain(
      '// titles of block styles, lists and decorators are not converted',
    )
  })

  test('a span among the inline types gives the decorators, as toClassicSchema() wrote it up to 0.7', () => {
    const {code} = convert([
      doc([
        {
          name: 'body',
          type: 'array',
          of: [
            {
              type: 'block',
              of: [
                {
                  type: 'object',
                  name: 'span',
                  fields: [
                    {
                      name: 'marks',
                      type: 'array',
                      of: [
                        {type: 'string', options: {list: ['strong']}},
                        {type: 'string'},
                      ],
                    },
                    {name: 'text', type: 'string'},
                  ],
                },
              ],
            },
          ],
        },
      ]),
    ])
    expect(code).toContain(
      "body: s.optional(s.array(s.block({decorator: s.literal('strong')}))),",
    )
  })

  test('a block named other than block', () => {
    const {code} = convert([
      doc([
        {name: 'body', type: 'array', of: [{type: 'block', name: 'paragraph'}]},
      ]),
    ])
    expect(code).toContain(
      "body: s.optional(s.array(s.block({_type: s.literal('paragraph')})))",
    )
  })

  test('several blocks are a union', () => {
    const {code} = convert([
      doc([
        {
          name: 'body',
          type: 'array',
          of: [{type: 'block'}, {type: 'block', name: 'quote'}],
        },
      ]),
    ])
    expect(code).toContain(`body: s.optional(s.array(s.union([
    s.block({}),
    s.block({_type: s.literal('quote')}),
  ]))),`)
  })

  test('primitive members of a block are not converted', () => {
    const {code} = convert([
      doc([
        {
          name: 'body',
          type: 'array',
          of: [{type: 'block', of: [{type: 'string'}]}],
        },
      ]),
    ])
    expect(code).toContain(
      '// body: block member of type "string" is not converted: inline members must be objects',
    )
  })
})

describe('what is not converted', () => {
  test('plugin types and cross-dataset references are comments', () => {
    const {code, module} = convert([
      doc([
        {name: 'color', type: 'color'},
        {
          name: 'external',
          type: 'crossDatasetReference',
          dataset: 'other',
          to: [{type: 'x'}],
        },
        {name: 'title', type: 'string'},
      ]),
    ])
    expect(code).toContain(
      '// color: "color" is not converted: it is not a built-in type or one of the given types, from a plugin perhaps',
    )
    expect(code).toContain(
      '// external: "crossDatasetReference" is not converted: cross-dataset references have no typed counterpart',
    )
    expect(
      Object.keys(module.Doc.shape).filter(name => !name.startsWith('_')),
    ).toEqual(['title'])
  })

  test('components and icons are comments', () => {
    const icon = () => null
    const {code} = convert([
      doc([{name: 'title', type: 'string', components: {input: icon}}], {
        icon,
        groups: [{name: 'main', icon}],
        preview: {select: {title: 'title'}, component: icon},
      }),
    ])
    expect(code).toContain(
      '// Not converted: components. Add with studio: {components}',
    )
    expect(code).toContain('// Not converted: icon. Add with studio: {icon}')
    expect(code).toContain('// Not converted: group icons')
    expect(code).toContain('// Not converted: preview.component')
  })

  test('types and fields without a name, and a second type with the same name', () => {
    const {code} = convert([
      doc([{type: 'string'}, {name: 'x'}]),
      {type: 'object', fields: []},
      {type: 'document', name: 'doc', fields: []},
    ])
    expect(code).toContain(
      '// A type without a name or type is not converted: {"type":"object","fields":[]}',
    )
    expect(code).toContain('// A second type named "doc" is not converted')
    expect(code).toContain('// A field without a name: {"type":"string"}')
    expect(code).toContain('// x: a definition without a type: {"name":"x"}')
  })

  test('array members that are documents or have no type', () => {
    const {code} = convert([
      doc([
        {name: 'docs', type: 'array', of: [{type: 'doc'}]},
        {name: 'empty', type: 'array', of: []},
      ]),
    ])
    expect(code).toContain(
      `// docs: array member of type "doc": a document type can't be an array member; use a reference`,
    )
    expect(code).toContain(
      '// empty: an array without members that can be converted',
    )
  })
})

describe('names', () => {
  test('consts are PascalCase and unique, and avoid global names', () => {
    const {module} = convert([
      {type: 'document', name: 'blog-post', fields: []},
      {type: 'document', name: 'blogPost', fields: []},
      {type: 'object', name: 'date', fields: []},
      {type: 'object', name: '3d', fields: []},
    ])
    expect(Object.keys(module).sort()).toEqual([
      'BlogPost',
      'BlogPost2',
      'DateType',
      'Type3d',
    ])
  })

  test('a member of a named type with its own name is stored with the type name', () => {
    const {code} = convert([
      doc([{name: 'list', type: 'array', of: [{type: 'item', name: 'entry'}]}]),
      {type: 'object', name: 'item', fields: []},
    ])
    expect(code).toContain(
      '// list: array member "entry": stored with _type "item", not its own name',
    )
  })
})

describe('annotations', () => {
  test('deprecated becomes an annotation on the creator', () => {
    const types = [
      doc([
        {name: 'a', type: 'string', deprecated: {reason: 'Use b'}},
        {
          name: 'b',
          type: 'object',
          deprecated: {reason: 'Gone'},
          fields: [{name: 'c', type: 'string'}],
        },
        {
          name: 'd',
          type: 'reference',
          to: {type: 'doc'},
          deprecated: {reason: 'Old'},
        },
        {
          name: 'e',
          type: 'array',
          of: [{type: 'string'}],
          deprecated: {reason: 'Old'},
        },
        {
          name: 'f',
          type: 'string',
          options: {list: ['x', 'y'], layout: 'radio'},
          deprecated: {reason: 'Old'},
        },
        {
          name: 'g',
          type: 'image',
          deprecated: {reason: 'Old'},
        },
      ]),
    ]
    const {code, studio} = roundTrip(types)
    expect(code).toContain("a: s.optional(s.string({deprecated: 'Use b'})),")
    expect(code).toContain(
      "b: s.optional(s.object({c: s.optional(s.string())}, {deprecated: 'Gone'})),",
    )
    expect(code).toContain(
      "get d() {\n    return s.optional(s.reference(Doc, {deprecated: 'Old'}))",
    )
    expect(code).toContain(
      "e: s.optional(s.array(s.string(), {deprecated: 'Old'})),",
    )
    expect(code).toContain(
      "f: s.optional(s.enum(['x', 'y'], {deprecated: 'Old'})),",
    )
    expect(code).toContain("g: s.optional(s.image({}, {deprecated: 'Old'})),")
    expect(
      (studio as Loose)[0].fields.map((field: Loose) => field.deprecated),
    ).toEqual(
      Array(6).fill(expect.objectContaining({reason: expect.any(String)})),
    )
  })

  test('on a named type', () => {
    const {code} = convert([
      doc([{name: 'seo', type: 'seo', deprecated: {reason: 'Old'}}]),
      {
        name: 'seo',
        type: 'object',
        deprecated: {reason: 'Gone'},
        readOnly: true,
        hidden: true,
        initialValue: {},
        fields: [],
      },
    ])
    expect(code).toContain(
      "export const Seo = s.object({_type: s.literal('seo')}, {deprecated: 'Gone'})",
    )
    expect(code).toContain(
      '// seo: its annotations (deprecated, or the title of an image or file field) are not converted on a field of a named type',
    )
    expect(code).toContain(
      'seo: {studio: {hidden: true, initialValue: {}, readOnly: true}}',
    )
  })

  test('a title that is not a string is a Studio property', () => {
    const {code} = convert([
      doc([{name: 'a', type: 'string', title: {en: 'A', no: 'A'}}]),
    ])
    expect(code).toContain("a: {studio: {title: {en: 'A', no: 'A'}}}")
  })
})

describe('more of what is not converted', () => {
  test('fields of type block or document, references without targets and arrays without members', () => {
    const {code} = convert([
      doc([
        {name: 'b', type: 'block'},
        {name: 'd', type: 'document', fields: []},
        {name: 'r', type: 'reference'},
        {name: 'a', type: 'array'},
      ]),
    ])
    expect(code).toContain('b: s.optional(s.block({})),')
    expect(code).toContain('// d: an inline document is not converted')
    expect(code).toContain('// r: a reference without document types in `to`')
    expect(code).toContain(
      '// a: an array without members that can be converted',
    )
  })

  test('members a form can not describe, or that can not be members', () => {
    const {code} = convert([
      doc([
        {
          name: 'tags',
          type: 'array',
          of: [{type: 'string', title: 'Tag', hidden: true}],
        },
        {name: 'odd', type: 'array', of: [{}, {type: 'list'}, {type: 'color'}]},
        {
          name: 'media',
          type: 'array',
          of: [
            {type: 'photo', title: 'Photo'},
            {type: 'reference', name: 'link', to: {type: 'doc'}},
          ],
        },
        {name: 'labels', type: 'array', of: [{type: 'label'}]},
        {
          name: 'rows',
          type: 'array',
          of: [{type: 'object', fields: [], readOnly: true}],
        },
      ]),
      {name: 'list', type: 'array', of: [{type: 'string'}]},
      {name: 'photo', type: 'image'},
      {
        name: 'label',
        type: 'string',
        options: {
          list: [
            {title: 'A', value: 'a'},
            {title: 'B', value: 'b'},
          ],
        },
      },
    ])
    expect(code).toContain(
      '// tags: the form of a primitive array item can only have a title; the rest is not converted',
    )
    expect(code)
      .toContain(`// odd: array member of type "undefined": a definition without a type: {}
  // odd: array member of type "list": an array can't be an array member
  // odd: array member of type "color": "color" is not converted: it is not a built-in type or one of the given types, from a plugin perhaps`)
    expect(code).toContain(
      `// media: array member "link": stored with _type "reference" in the typed schema`,
    )
    expect(code).toContain(
      `// media: array member of type "photo": its form is not converted, a form can't describe it yet`,
    )
    expect(code).toContain(
      "labels: s.optional(s.array(s.union([s.literal('a'), s.literal('b')]))),",
    )
    expect(code).toContain('rows: {item: {studio: {readOnly: true}}},')
  })

  test('blocks: a span without marks, inline types that are not converted, several annotations and inline types', () => {
    const {code} = convert([
      doc([
        {
          name: 'body',
          type: 'array',
          of: [
            {
              type: 'block',
              of: [
                {type: 'object', name: 'span'},
                {type: 'color'},
                {type: 'a'},
                {type: 'image'},
              ],
              marks: {
                annotations: [{type: 'a'}, {type: 'b'}, {type: 'string'}],
              },
            },
            {type: 'a'},
            {type: 'b'},
          ],
        },
      ]),
      {name: 'a', type: 'object', fields: []},
      {name: 'b', type: 'object', fields: []},
    ])
    expect(code).toContain(`body: s.optional(s.portableText({
    block: s.block({
      annotation: s.union([A, B]),
      inline: s.union([A, s.image()]),
    }),
    element: s.union([A, B]),
  })),`)
    expect(code).toContain(
      '// body: array member of type "color": "color" is not converted',
    )
  })

  test('long values are shortened in comments', () => {
    const {code} = convert([
      undefined,
      {
        type: 'object',
        fields: [{name: 'a-very-long-field-name', type: 'string'}],
      },
    ])
    expect(code).toContain(
      '// A type without a name or type is not converted: undefined',
    )
    expect(code).toContain(
      '// A type without a name or type is not converted: {"type":"object","fields":[{"name":"a-very-long-field-nam...',
    )
  })
})

describe('order of declarations', () => {
  test('a cycle through a reference in an array type is broken at a document field', () => {
    const types = [
      {
        type: 'document',
        name: 'post',
        fields: [{name: 'body', type: 'blockContent'}],
      },
      {
        name: 'blockContent',
        type: 'array',
        of: [{type: 'block'}, {type: 'reference', to: {type: 'post'}}],
      },
    ]
    const {code, studio} = roundTrip(types)
    expect(code).toContain(`export const Post = s.document({
  _type: s.literal('post'),
  get body() {
    return s.optional(BlockContent)
  },
})`)
    expect(code).toContain(`export const BlockContent = s.portableText({
  block: s.block({}),
  element: s.reference(Post),
})`)
    const [body] = (studio as Loose)[0].fields
    expect(body.of.map((member: Loose) => member.type)).toEqual([
      'block',
      'reference',
    ])
    expect(body.of[1]).toEqual({type: 'reference', to: {type: 'post'}})
  })
})

describe('edge cases', () => {
  test('validation that is not a function, returns other values, or is async', () => {
    const {code} = convert(
      [
        doc([
          {
            name: 'a',
            type: 'string',
            validation: [fn('(rule) => rule.required()')],
          },
          {
            name: 'b',
            type: 'string',
            validation: fn('(rule) => [rule.required(), String(rule)]'),
          },
          {
            name: 'c',
            type: 'string',
            validation: fn('async (rule) => rule.required()'),
          },
          {
            name: 'd',
            type: 'string',
            validation: fn('(rule) => [rule.required(), true]'),
          },
          {
            name: 'e',
            type: 'string',
            validation: fn("(rule) => rule.max(rule.valueOfField('limit'))"),
          },
        ]),
      ],
      // the unrecorded validation has untyped parameters
      {typecheck: false},
    )
    expect(code).toContain('a: s.optional(s.string()),')
    expect(code).toContain(
      'a: {studio: {validation: [(rule) => rule.required()]}}',
    )
    for (const name of ['b', 'c', 'd']) {
      expect(code).toContain(
        `// ${name}: its validation could not be read, so the field may be required`,
      )
    }
    expect(code).toContain(
      "validation: (rule: Rule) => rule.max(rule.valueOfField('limit')),",
    )
  })

  test('a named object type without fields, a read-only document, a slug member and a primitive member without a title', () => {
    const {code} = convert([
      doc(
        [
          {name: 'empty', type: 'empty'},
          {name: 'slugs', type: 'array', of: [{type: 'slug', title: 'Slug'}]},
          {name: 'tags', type: 'array', of: [{type: 'string', hidden: true}]},
        ],
        {readOnly: true},
      ),
      {name: 'empty', type: 'object'},
    ])
    expect(code).toContain(
      "export const Empty = s.object({_type: s.literal('empty')})",
    )
    expect(code).toContain('  readonly: true,')
    expect(code).toContain(`slugs: s.optional(s.array(s.object({
    _type: s.literal('slug'),
    current: s.string(),
  }))),`)
    expect(code).toContain(
      "slugs: {items: {slug: {title: 'Slug', studio: {type: 'slug'}}}}",
    )
    expect(code).toContain(
      '// tags: the form of a primitive array item can only have a title; the rest is not converted',
    )
  })
})
