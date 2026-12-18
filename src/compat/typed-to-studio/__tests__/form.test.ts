import {expect, test} from 'vitest'

import {array} from '../../../creators/array'
import {boolean} from '../../../creators/boolean'
import {dateTime} from '../../../creators/dateTime'
import {document} from '../../../creators/document'
import {enum as enumOf} from '../../../creators/enum'
import {geopoint} from '../../../creators/geopoint'
import {literal} from '../../../creators/literal'
import {number} from '../../../creators/number'
import {object} from '../../../creators/object'
import {optional} from '../../../creators/optional'
import {reference} from '../../../creators/reference'
import {string} from '../../../creators/string'
import {defineForm} from '../../../form/defineForm'
import {mergeStudioSchemas, toStudioSchema} from '../toStudioSchema'

type Loose = any

/** A stand-in for Studio's rule builder that records the calls made on it */
function recordRule(calls: string[] = []) {
  const rule: Loose = new Proxy(
    {calls},
    {
      get: (target, method) =>
        method === 'calls'
          ? target.calls
          : (...args: unknown[]) =>
              recordRule([...calls, `${String(method)}(${args.join()})`]),
    },
  )
  return rule
}

function fieldsOf(definition: Loose): Loose[] {
  return definition.fields
}

function fieldNamed(definition: Loose, name: string): Loose {
  const field = fieldsOf(definition).find(candidate => candidate.name === name)
  expect(field, `no field named ${name}`).toBeTruthy()
  return field
}

const Owner = document({_type: literal('owner'), name: string()})

const Pet = document({
  _type: literal('pet'),
  name: string({title: 'Name', description: 'What it answers to'}),
  notes: optional(string()),
  kind: enumOf({Cat: 'cat', Dog: 'dog', Parrot: 'parrot'}),
  legs: optional(number({min: 0, max: 4, step: 1})),
  owner: optional(reference(Owner)),
  home: optional(geopoint()),
  chipped: optional(boolean()),
  chip: optional(object({provider: string(), id: string()})),
  vetVisits: optional(array(dateTime())),
  toys: optional(array(object({_type: literal('toy'), name: string()}))),
})

test('without a form, fields come in schema order with their annotations', () => {
  const [pet] = toStudioSchema(Pet)
  expect(pet?.name).toBe('pet')
  expect(fieldsOf(pet).map(field => field.name)).toEqual(
    Object.keys(Pet.shape).filter(name => !name.startsWith('_')),
  )
  const name = fieldNamed(pet, 'name')
  expect(name.type).toBe('string')
  expect(name.title).toBe('Name')
  expect(name.description).toBe('What it answers to')
  expect(fieldNamed(pet, 'owner').to).toEqual({type: 'owner'})
  expect(fieldNamed(pet, 'home').type).toBe('geopoint')
  expect(fieldNamed(pet, 'vetVisits').of).toEqual([{type: 'datetime'}])
})

test('fields are required unless optional, within their number constraints', () => {
  const [pet] = toStudioSchema(Pet)
  expect(fieldNamed(pet, 'name').validation(recordRule()).calls).toEqual([
    'required()',
  ])
  expect(fieldNamed(pet, 'legs').validation(recordRule()).calls).toEqual([
    'min(0)',
    'max(4)',
    'integer()',
  ])
  expect(fieldNamed(pet, 'notes').validation).toBe(undefined)
})

test('a form sets how fields are presented, in schema order', () => {
  const isChipped = ({parent}: {parent?: {chipped?: boolean}}) =>
    !parent?.chipped
  const input = () => null
  const preview = {select: {title: 'name'}}

  const form = defineForm(Pet, {
    liveEdit: true,
    groups: [{name: 'health', title: 'Health', default: true}],
    fieldsets: [{name: 'chip', title: 'Chip', collapsible: true}],
    preview,
    fields: {
      kind: {
        layout: 'radio',
        types: {Cat: {title: 'Feline'}, Parrot: {hidden: true}},
        none: {title: 'Unknown'},
      },
      name: {title: 'Call name'},
      notes: {multiline: true},
      legs: {
        initialValue: 4,
        studio: {validation: (rule: Loose) => rule.custom('even')},
      },
      owner: {readonly: true},
      home: {studio: {components: {input}}},
      chipped: {group: 'health', fieldset: 'chip'},
      chip: {
        hidden: isChipped,
        fieldset: 'chip',
        fields: {id: {title: 'Chip id'}, provider: {}},
      },
      vetVisits: {draggable: false, studio: {options: {layout: 'tags'}}},
      toys: {items: {toy: {title: 'Toy', fields: {name: {title: 'Toy name'}}}}},
    },
  })
  const [pet, toy] = toStudioSchema(Pet, {form}) as Loose[]

  expect(pet.liveEdit).toBe(true)
  expect(pet.groups).toEqual([{name: 'health', title: 'Health', default: true}])
  expect(pet.fieldsets).toEqual([
    {
      name: 'chip',
      title: 'Chip',
      options: {collapsible: true, collapsed: undefined, columns: undefined},
    },
  ])
  expect(pet.preview).toBe(preview)
  expect(fieldsOf(pet).map(field => field.name)).toEqual(
    Object.keys(Pet.shape).filter(name => !name.startsWith('_')),
  )

  expect(fieldNamed(pet, 'kind').options).toEqual({
    list: [
      {title: 'Unknown', value: undefined},
      {title: 'Feline', value: 'cat'},
      {title: 'Dog', value: 'dog'},
    ],
    layout: 'radio',
  })
  // the form's title wins over the annotation, the description stays
  expect(fieldNamed(pet, 'name').title).toBe('Call name')
  expect(fieldNamed(pet, 'name').description).toBe('What it answers to')
  expect(fieldNamed(pet, 'notes').type).toBe('text')
  expect(fieldNamed(pet, 'legs').initialValue).toBe(4)
  expect(
    fieldNamed(pet, 'legs')
      .validation(recordRule())
      .map((rule: Loose) => rule.calls),
  ).toEqual([['min(0)', 'max(4)', 'integer()'], ['custom(even)']])
  expect(fieldNamed(pet, 'owner').readOnly).toBe(true)
  expect(fieldNamed(pet, 'home').components.input).toBe(input)
  expect(fieldNamed(pet, 'chipped').group).toBe('health')
  expect(fieldNamed(pet, 'chipped').fieldset).toBe('chip')

  const chip = fieldNamed(pet, 'chip')
  expect(chip.hidden).toBe(isChipped)
  expect(fieldsOf(chip).map(field => [field.name, field.title])).toEqual([
    ['provider', undefined],
    ['id', 'Chip id'],
  ])

  expect(fieldNamed(pet, 'vetVisits').options).toEqual({
    sortable: false,
    layout: 'tags',
  })
  // an object with a `_type` is a type of its own, referred to by name
  expect(fieldNamed(pet, 'toys').of).toEqual([{type: 'toy', title: 'Toy'}])
  expect(toy.name).toBe('toy')
  expect(fieldNamed(toy, 'name').title).toBe('Toy name')
})

test('a named type that two documents use is kept once', () => {
  const Tag = object({_type: literal('tag'), label: string()})
  const Post = document({_type: literal('post'), tag: optional(Tag)})
  const Page = document({_type: literal('page'), tags: array(Tag)})

  const types = mergeStudioSchemas(toStudioSchema(Post), toStudioSchema(Page))
  expect(types.map(type => type.name)).toEqual(['post', 'tag', 'page'])
  expect(fieldNamed(types[0], 'tag').type).toBe('tag')

  const form = defineForm(Page, {
    fields: {tags: {items: {tag: {fields: {label: {title: 'Label'}}}}}},
  })
  expect(() =>
    mergeStudioSchemas(toStudioSchema(Post), toStudioSchema(Page, {form})),
  ).toThrow(/Two different types are named "tag"/)
})

test('a field can take a type Studio already has', () => {
  const Icon = object({_type: literal('icon'), name: string()})
  const Place = document({_type: literal('place'), icon: Icon})
  const form = defineForm(Place, {fields: {icon: {studio: {type: 'icon'}}}})

  const types = toStudioSchema(Place, {form}) as Loose[]
  expect(types.length).toBe(1)
  expect(fieldNamed(types[0], 'icon').type).toBe('icon')
})

test('an array item can take a type Studio already has', () => {
  const Slug = object({_type: literal('slug'), current: string()})
  const Page = document({_type: literal('page'), slugs: array(Slug)})
  const form = defineForm(Page, {
    fields: {slugs: {items: {slug: {title: 'Slug', studio: {type: 'slug'}}}}},
  })

  const types = toStudioSchema(Page, {form}) as Loose[]
  expect(types.length).toBe(1)
  expect(fieldNamed(types[0], 'slugs').of).toEqual([
    {type: 'slug', title: 'Slug'},
  ])
})

test('studio.validation of an array item is applied to the item', () => {
  const Tag = object({_type: literal('tag'), label: string()})
  const Post = document({_type: literal('post'), tags: array(Tag)})
  const form = defineForm(Post, {
    fields: {
      tags: {
        items: {
          tag: {studio: {validation: (rule: Loose) => rule.custom('tag')}},
        },
      },
    },
  })

  const [post] = toStudioSchema(Post, {form}) as Loose[]
  const [tag] = fieldNamed(post, 'tags').of
  expect(tag.type).toBe('tag')
  expect(tag.validation(recordRule()).calls).toEqual(['custom(tag)'])
})

test('studio.validation of a document form is applied to the document', () => {
  const form = defineForm(Owner, {
    studio: {validation: (rule: Loose) => rule.custom('owner')},
  })
  const [owner] = toStudioSchema(Owner, {form}) as Loose[]
  expect(owner.validation(recordRule()).calls).toEqual(['custom(owner)'])
})

test('a document has no validation without a form that gives one', () => {
  const [owner] = toStudioSchema(Owner) as Loose[]
  expect(owner.validation).toBe(undefined)
})

test('a form with a field the schema lacks is refused', () => {
  expect(() =>
    toStudioSchema(Owner, {form: {fields: {name: {}, age: {}}} as Loose}),
  ).toThrow(/The form has fields the schema does not: age/)
})

test('a form sets the title, description and readOnly of the document', () => {
  const form = defineForm(Owner, {
    title: 'Pet owner',
    description: 'Who the pet lives with',
    readonly: true,
    fields: {name: {description: 'Full name'}},
  })
  const [owner] = toStudioSchema(Owner, {form}) as Loose[]
  expect(owner.title).toBe('Pet owner')
  expect(owner.description).toBe('Who the pet lives with')
  expect(owner.readOnly).toBe(true)
  expect(fieldNamed(owner, 'name').description).toBe('Full name')
})

test('a fieldset without options has no options', () => {
  const form = defineForm(Owner, {fieldsets: [{name: 'main', title: 'Main'}]})
  const [owner] = toStudioSchema(Owner, {form}) as Loose[]
  expect(owner.fieldsets).toEqual([{name: 'main', title: 'Main'}])
})

test('exclusive number bounds become greaterThan and lessThan', () => {
  const Reading = document({
    _type: literal('reading'),
    value: number({gt: 0, lt: 10}),
  })
  const [reading] = toStudioSchema(Reading)
  expect(fieldNamed(reading, 'value').validation(recordRule()).calls).toEqual([
    'required()',
    'greaterThan(0)',
    'lessThan(10)',
  ])
})

test('array items take their options from `item`', () => {
  const Trip = document({
    _type: literal('trip'),
    stops: array(object({at: dateTime()})),
    tags: array(string()),
    route: array(geopoint()),
  })
  const form = defineForm(Trip, {
    fields: {
      stops: {item: {title: 'Stop', fields: {at: {title: 'At'}}}},
      tags: {item: {title: 'Tag'}},
    },
  })
  const [trip] = toStudioSchema(Trip, {form}) as Loose[]
  const [stop] = fieldNamed(trip, 'stops').of
  expect(stop.title).toBe('Stop')
  expect(fieldNamed(stop, 'at').title).toBe('At')
  expect(fieldNamed(trip, 'tags').of).toEqual([{type: 'string', title: 'Tag'}])
  expect(fieldNamed(trip, 'route').of).toEqual([{type: 'geopoint'}])
})
