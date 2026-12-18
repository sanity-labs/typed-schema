import * as s from '@sanity-labs/typed-schema'
import {describe, expect, test} from 'vitest'

import {withKeys} from './formEdits'
import {
  buildFormModel,
  type FormMember,
  type FormNode,
  titleFromName,
} from './formModel'

const Pet = s.document({
  _type: s.literal('pet'),
  name: s.string({title: 'Pet name'}),
  species: s.enum(['cat', 'dog', 'rabbit']),
  nickname: s.optional(s.string()),
  owner: s.object({name: s.string(), phone: s.optional(s.string())}),
  chipped: s.boolean(),
  chipId: s.optional(s.string()),
  tags: s.optional(s.array(s.string())),
  toys: s.optional(
    s.array(
      s.union([
        s.object({_type: s.literal('ball'), color: s.string()}),
        s.object({_type: s.literal('rope'), length: s.number()}),
      ]),
    ),
  ),
})

type Object = Extract<FormNode, {kind: 'object'}>

function root(node: FormNode): Object {
  if (node.kind !== 'object') throw new Error(`Expected an object node`)
  return node
}

function field(node: Object, name: string): FormNode {
  for (const member of node.members) {
    if (member.kind === 'field' && member.name === name) return member.node
    if (member.kind === 'fieldset') {
      const inner = member.fields.find(f => f.name === name)
      if (inner) return inner.node
    }
  }
  throw new Error(`No field ${name}`)
}

function names(members: FormMember[]) {
  return members.map(member =>
    member.kind === 'field'
      ? member.name
      : `${member.name}(${member.fields.map(f => f.name).join(',')})`,
  )
}

describe('buildFormModel', () => {
  test('titles fields from their names, and leaves out system fields', () => {
    const model = root(buildFormModel(Pet, undefined, {}, []).root)
    expect(names(model.members)).toEqual([
      'name',
      'species',
      'nickname',
      'owner',
      'chipped',
      'chipId',
      'tags',
      'toys',
    ])
    expect(field(model, 'name').title).toBe('Pet name')
    expect(field(model, 'chipId').title).toBe('Chip id')
    expect(field(model, 'nickname').optional).toBe(true)
  })

  test('calls hidden and readonly with the object the field is in', () => {
    const form = s.defineForm(Pet, {
      fields: {
        chipId: {hidden: ({parent}) => !parent?.chipped},
        name: {readonly: ({document}) => document?.['_id'] === 'locked'},
      },
    })
    const unchipped = root(
      buildFormModel(Pet, form, {_type: 'pet', chipped: false}, []).root,
    )
    expect(names(unchipped.members)).not.toContain('chipId')
    expect(field(unchipped, 'name').readonly).toBe(false)

    const chipped = root(
      buildFormModel(Pet, form, {_id: 'locked', chipped: true}, []).root,
    )
    expect(names(chipped.members)).toContain('chipId')
    expect(field(chipped, 'name').readonly).toBe(true)
  })

  test('counts a callback that throws as false', () => {
    const form = s.defineForm(Pet, {
      fields: {
        chipId: {
          hidden: () => {
            throw new Error('oops')
          },
        },
      },
    })
    const model = root(buildFormModel(Pet, form, {}, []).root)
    expect(names(model.members)).toContain('chipId')
  })

  test('makes a document read-only, fields and all', () => {
    const form = s.defineForm(Pet, {readonly: true})
    const model = root(buildFormModel(Pet, form, {}, []).root)
    expect(field(model, 'name').readonly).toBe(true)
    expect(field(root(field(model, 'owner')), 'name').readonly).toBe(true)
  })

  test('places fieldsets at their first field, with their groups', () => {
    const form = s.defineForm(Pet, {
      groups: [{name: 'health', title: 'Health', default: true}],
      fieldsets: [{name: 'chip', title: 'Chip', collapsible: true}],
      fields: {
        chipped: {fieldset: 'chip', group: 'health'},
        chipId: {fieldset: 'chip', group: ['health']},
      },
    })
    const model = root(buildFormModel(Pet, form, {}, []).root)
    expect(names(model.members)).toEqual([
      'name',
      'species',
      'nickname',
      'owner',
      'chip(chipped,chipId)',
      'tags',
      'toys',
    ])
    expect(model.groups).toEqual([
      {name: 'health', title: 'Health', default: true},
    ])
    const chip = model.members.find(member => member.kind === 'fieldset')
    expect(chip).toMatchObject({
      title: 'Chip',
      collapsible: true,
      collapsed: false,
      groups: ['health'],
    })
  })

  test('offers enum values with their titles, without hidden ones', () => {
    const form = s.defineForm(Pet, {
      fields: {
        species: {
          layout: 'radio',
          types: {cat: {title: 'Cat'}, rabbit: {hidden: true}},
        },
      },
    })
    const model = root(buildFormModel(Pet, form, {}, []).root)
    expect(field(model, 'species')).toMatchObject({
      kind: 'select',
      layout: 'radio',
      choices: [
        {value: 'cat', title: 'Cat'},
        {value: 'dog', title: 'dog'},
      ],
    })
    expect(field(model, 'species')).not.toHaveProperty('none')
  })

  test('shows parse issues at their field, and counts the rest', () => {
    const model = buildFormModel(Pet, undefined, {}, [
      {path: ['name'], message: 'Required'},
      {path: ['_id'], message: 'Not a string'},
    ])
    expect(field(root(model.root), 'name').issues).toEqual(['Required'])
    expect(model.otherIssues).toBe(1)
  })

  test('builds array items, and what can be added', () => {
    const value = {
      tags: ['a'],
      toys: [
        {_type: 'ball', _key: 'k1', color: 'red'},
        {_type: 'rope', _key: 'k2', length: 3},
      ],
    }
    const model = root(buildFormModel(Pet, undefined, value, []).root)
    const toys = field(model, 'toys')
    expect(toys).toMatchObject({
      kind: 'array',
      keyed: true,
      add: [
        {name: 'ball', title: 'Ball', template: {_type: 'ball'}},
        {name: 'rope', title: 'Rope', template: {_type: 'rope'}},
      ],
      items: [
        {key: 'k1', summary: 'red', node: {kind: 'object', path: ['toys', 0]}},
        {key: 'k2', summary: 'Rope', node: {kind: 'object', path: ['toys', 1]}},
      ],
    })
    expect(field(model, 'tags')).toMatchObject({
      kind: 'array',
      keyed: false,
      add: [{template: ''}],
      items: [{key: '0', node: {kind: 'string', path: ['tags', 0]}}],
    })
  })

  test('starts a new block as a valid empty paragraph', () => {
    const Body = s.portableText({
      block: s.block({style: s.union([s.literal('normal'), s.literal('h1')])}),
      element: s.object({_type: s.literal('codeBlock'), code: s.string()}),
    })
    const node = buildFormModel(Body, undefined, [], []).root
    if (node.kind !== 'array') throw new Error('Expected an array node')
    const block = node.add.find(type => type.name === 'block')
    expect(block?.template).toEqual({
      _type: 'block',
      style: 'normal',
      markDefs: [],
      children: [{_type: 'span', text: '', marks: []}],
    })
    const item = {...(withKeys(block!.template) as object), _key: 'b1'}
    expect(s.parse(Body, [item]).ok).toBe(true)
  })

  test('renders the union member the _type picks', () => {
    const Card = s.object({
      media: s.union([
        s.object({_type: s.literal('photo'), url: s.string()}),
        s.object({_type: s.literal('video'), id: s.string()}),
      ]),
    })
    const model = root(
      buildFormModel(Card, undefined, {media: {_type: 'video'}}, []).root,
    )
    const media = field(model, 'media')
    expect(media.kind).toBe('union')
    if (media.kind !== 'union') return
    expect(media.types.map(type => type.name)).toEqual(['photo', 'video'])
    expect(names(root(media.current!).members)).toEqual(['id'])
  })

  test('prepares the preview and collects initial values', () => {
    const form = s.defineForm(Pet, {
      preview: {
        select: {title: 'name', owner: 'owner.name'},
        prepare: ({title, owner}) => ({title, subtitle: `Owned by ${owner}`}),
      },
      fields: {
        species: {initialValue: 'cat'},
        chipped: {initialValue: false},
        owner: {fields: {name: {initialValue: 'Unknown'}}},
      },
    })
    const model = buildFormModel(
      Pet,
      form,
      {name: 'Mittens', owner: {name: 'Ada'}},
      [],
    )
    expect(model.preview).toEqual({title: 'Mittens', subtitle: 'Owned by Ada'})
    expect(model.initialValue).toEqual({
      _type: 'pet',
      species: 'cat',
      chipped: false,
      owner: {name: 'Unknown'},
    })
  })

  test('stops at a recursive schema with no input to follow', () => {
    const Node = s.object({
      label: s.string(),
      get child() {
        return s.optional(Node)
      },
    })
    let node: FormNode = buildFormModel(Node, undefined, {}, []).root
    let depth = 0
    while (node.kind === 'object') {
      node = field(node, 'child')
      depth++
    }
    expect(node.kind).toBe('unsupported')
    expect(depth).toBeGreaterThan(5)
  })
})

test('titleFromName', () => {
  expect(titleFromName('firstName')).toBe('First name')
  expect(titleFromName('chip_id')).toBe('Chip id')
  expect(titleFromName(undefined)).toBe('')
})
