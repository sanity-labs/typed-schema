# Sanity Studio with typed schemas using compat layer

## Example

```ts
import {toStudioSchema} from '@sanity-labs/typed-schema'
import {visionTool} from '@sanity/vision'
import {defineConfig} from 'sanity'
import {structureTool} from 'sanity/structure'

import {Human} from './schemas/human'

export default defineConfig({
  name: 'default',
  title: 'Typed Schema Studio',

  projectId: 'ppsg7ml5',
  dataset: 'production',

  plugins: [structureTool(), visionTool()],

  schema: {
    types: toStudioSchema(Human),
    //      ^--- this is all you need
  },
})
```
