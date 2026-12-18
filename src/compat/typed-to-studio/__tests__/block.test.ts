import {expect, test} from 'vitest'

import {array} from '../../../creators/array'
import {block} from '../../../creators/block'
import {document} from '../../../creators/document'
import {image} from '../../../creators/image'
import {literal} from '../../../creators/literal'
import {object} from '../../../creators/object'
import {reference} from '../../../creators/reference'
import {string} from '../../../creators/string'
import {union} from '../../../creators/union'
import {toStudioSchema} from '../toStudioSchema'
import {withoutValidation} from './withoutValidation'

const Author = document({_type: literal('author'), name: string()})

test('a block lists its styles, lists, decorators and annotations, and only inline types in `of`', () => {
  const Article = document({
    _type: literal('article'),
    body: array(
      block({
        style: union([literal('normal'), literal('h1')]),
        list: literal('bullet'),
        decorator: union([literal('strong'), literal('em'), literal('code')]),
        inline: reference(Author),
        annotation: union([
          object({_type: literal('link'), href: string()}),
          reference(Author),
        ]),
      }),
    ),
  })

  const [article, link] = withoutValidation(toStudioSchema(Article)) as any[]
  expect(article.fields[0].of).toEqual([
    {
      type: 'block',
      name: 'block',
      styles: [
        {title: 'normal', value: 'normal'},
        {title: 'h1', value: 'h1'},
      ],
      lists: [{title: 'bullet', value: 'bullet'}],
      marks: {
        decorators: [
          {title: 'strong', value: 'strong'},
          {title: 'em', value: 'em'},
          {title: 'code', value: 'code'},
        ],
        annotations: [
          {type: 'link'},
          {type: 'reference', to: {type: 'author'}},
        ],
      },
      of: [{type: 'reference', to: {type: 'author'}}],
    },
  ])
  expect(link).toEqual({
    type: 'object',
    name: 'link',
    fields: [{name: 'href', type: 'string'}],
  })
})

test('a block without options keeps Studio defaults, but allows no annotations', () => {
  const Article = document({
    _type: literal('article'),
    body: array(block({})),
  })
  const [article] = withoutValidation(toStudioSchema(Article)) as any[]
  expect(article.fields[0].of).toEqual([
    {type: 'block', name: 'block', marks: {annotations: []}, of: []},
  ])
})

test('a block with a custom `_type` and an image inline', () => {
  const Article = document({
    _type: literal('article'),
    body: array(block({_type: literal('textBlock'), inline: image()})),
  })
  const [article] = withoutValidation(toStudioSchema(Article)) as any[]
  expect(article.fields[0].of).toEqual([
    {
      type: 'block',
      name: 'textBlock',
      marks: {annotations: []},
      of: [{type: 'image', name: 'image', fields: []}],
    },
  ])
})
