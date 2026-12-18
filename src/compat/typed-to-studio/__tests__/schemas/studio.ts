export const studioHuman = [
  {
    name: 'human',
    type: 'document',
    fields: [
      {
        name: 'name',
        type: 'string',
      },
      {
        name: 'birthTime',
        type: 'datetime',
      },
      {
        name: 'favoriteTimes',
        type: 'array',
        of: [{type: 'datetime'}],
      },
      {
        name: 'address',
        type: 'object',
        fields: [
          {
            name: 'street',
            type: 'string',
          },
          {
            name: 'city',
            type: 'reference',
            to: {type: 'city'},
          },
          {
            name: 'country',
            type: 'string',
          },
        ],
      },
      {
        type: 'array',
        name: 'citiesVisited',
        of: [{type: 'reference', to: {type: 'city'}}],
      },
      {
        name: 'profilePicture',
        type: 'image',
        fields: [
          {
            name: 'alt',
            type: 'string',
          },
        ],
      },
      {
        name: 'cv',
        type: 'file',
        fields: [
          {
            name: 'description',
            type: 'string',
          },
        ],
      },
      {
        name: 'portableText',
        type: 'array',
        of: [
          {
            type: 'block',
            name: 'myCustomBlock',
            styles: [
              {title: 'normal', value: 'normal'},
              {title: 'h1', value: 'h1'},
              {title: 'h2', value: 'h2'},
            ],
            lists: [
              {title: 'bullet', value: 'bullet'},
              {title: 'number', value: 'number'},
            ],
            marks: {
              decorators: [
                {title: 'strong', value: 'strong'},
                {title: 'em', value: 'em'},
              ],
              annotations: [{type: 'citation'}, {type: 'book'}],
            },
            of: [{type: 'author'}],
          },
          {
            name: 'image',
            type: 'image',
            fields: [],
          },
        ],
      },
      {
        name: 'pets',
        type: 'array',
        of: [{type: 'avine'}, {type: 'feline'}, {type: 'canine'}],
      },
    ],
  },
  {
    name: 'author',
    type: 'object',
    fields: [{name: 'name', type: 'string'}],
  },
  {
    name: 'citation',
    type: 'object',
    fields: [{name: 'foo', type: 'number'}],
  },
  {
    name: 'book',
    type: 'object',
    fields: [{name: 'bar', type: 'number'}],
  },
  {
    name: 'avine',
    type: 'object',
    fields: [
      {name: 'name', type: 'string'},
      {name: 'squeaks', type: 'boolean'},
    ],
  },
  {
    name: 'feline',
    type: 'object',
    fields: [
      {name: 'name', type: 'string'},
      {name: 'meows', type: 'boolean'},
    ],
  },
  {
    name: 'canine',
    type: 'object',
    fields: [
      {name: 'name', type: 'string'},
      {name: 'barks', type: 'boolean'},
    ],
  },
]
