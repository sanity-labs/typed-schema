# Sanity Studio with typed schemas using compat layer

## Example

```ts
import {toStudioSchema} from '@sanity-labs/typed-schema'
import {visionTool} from '@sanity/vision'
import {defineConfig} from 'sanity'
import {deskTool} from 'sanity/desk'

import {human} from './schemas/human'

export default defineConfig({
  name: 'default',
  title: 'Typed Schema Studio',

  projectId: 'ppsg7ml5',
  dataset: 'production',

  plugins: [deskTool(), visionTool()],

  schema: {
    types: toStudioSchema(human),
    //      ^--- this is all you need
  },
})
```
