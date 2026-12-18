import {test} from 'vitest'

import {array} from '../../creators/array'
import {boolean} from '../../creators/boolean'
import {dateTime} from '../../creators/dateTime'
import {document} from '../../creators/document'
import {enum as enumOf} from '../../creators/enum'
import {geopoint} from '../../creators/geopoint'
import {literal} from '../../creators/literal'
import {number} from '../../creators/number'
import {object} from '../../creators/object'
import {optional} from '../../creators/optional'
import {string} from '../../creators/string'
import {union} from '../../creators/union'
import {defineForm} from '../defineForm'

// Type tests: these pass by compiling.

const Address = object({
  street: string(),
  city: string(),
  country: string(),
})

const Person = document({
  _type: literal('person'),
  name: string(),
  age: optional(number()),
  role: enumOf({Admin: 'admin', Editor: 'editor'}),
  address: Address,
  employed: boolean(),
  employer: optional(string()),
  bio: optional(
    union([
      object({
        _type: literal('code'),
        text: string(),
        language: union([literal('js'), literal('ts')]),
      }),
      object({_type: literal('paragraph'), text: string()}),
    ]),
  ),
  addresses: array(
    union([
      object({_type: literal('address'), city: string()}),
      object({_type: literal('location'), country: string()}),
    ]),
  ),
  visits: array(object({at: dateTime()})),
  tags: array(string()),
  position: optional(geopoint()),
})

const addressForm = defineForm(Address, {
  title: 'Address',
  fields: {
    street: {readonly: true, title: 'Street'},
    city: {title: 'City'},
    country: {title: 'Country'},
  },
})

test('a form takes options for any field', () => {
  defineForm(Person, {
    liveEdit: true,
    groups: [{name: 'work', title: 'Work'}],
    fields: {
      name: {title: 'Name', initialValue: 'Unnamed'},
      age: {initialValue: 30},
      role: {layout: 'radio', types: {Admin: {title: 'Administrator'}}},
      address: addressForm,
      employed: {group: 'work'},
      // `parent` is the person as far as it is filled in
      employer: {group: 'work', hidden: ({parent}) => !parent?.employed},
      bio: {
        types: {
          code: {
            fields: {
              text: {multiline: true},
              language: {types: {js: {title: 'JavaScript'}, ts: {}}},
            },
          },
          paragraph: {fields: {text: {multiline: true}}},
        },
      },
      addresses: {
        draggable: true,
        items: {
          address: {fields: {city: {}}},
          location: {fields: {country: {}}},
        },
      },
      visits: {item: {fields: {at: {title: 'At'}}}},
      tags: {initialValue: ['new'], studio: {options: {layout: 'tags'}}},
      position: {title: 'Position'},
    },
  })
})

test('what the schema does not have is a type error', () => {
  defineForm(Address, {
    fields: {
      street: {},
      city: {},
      country: {},
      // @ts-expect-error not a field of Address
      zip: {},
    },
  })

  // fields without an entry are shown with their defaults
  defineForm(Address, {fields: {street: {readonly: true}}})
  defineForm(Address, {})

  defineForm(Address, {
    fields: {
      // @ts-expect-error an initial value has the type of the field
      street: {initialValue: 1},
      // @ts-expect-error parent has no such field
      city: {hidden: ({parent}) => !parent?.zip},
      country: {},
    },
  })

  defineForm(Person.shape.role, {
    // @ts-expect-error not a key of the enum
    types: {Owner: {title: 'Owner'}},
  })
})
