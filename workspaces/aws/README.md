<!-- prettier-ignore-start -->
<!-- banner:start -->
```text
                                ░██
                                ░██
░██    ░██ ░███████  ░███████░████████░███████ ░██░████
░██    ░██░██    ░██░██    ░██  ░██  ░██    ░██░███
 ░██  ░██ ░█████████░██         ░██  ░██    ░██░██
  ░██░██  ░██       ░██    ░██  ░██  ░██    ░██░██
   ░███    ░███████  ░███████    ░████░███████ ░██

 ░██████ ░██    ░██    ░██ ░███████
      ░██░██    ░██    ░██░██
 ░███████ ░██  ░████  ░██  ░███████
░██   ░██  ░██░██ ░██░██         ░██
 ░█████░██  ░███   ░███    ░███████
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

🟩 leyyo
🟩 vector
🟩 database
🟩 aws
🟩 s3-vectors

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

# @leyyo/vector-aws

The Amazon S3 Vectors driver of `@leyyo/vector`, on `@aws-sdk/client-s3vectors`. Applications import
the client from here (`s3vectors`).

```ts
import { AwsVectorStore } from '@leyyo/vector-aws';

AwsVectorStore.create('docs')
  .s3vectors({ vectorBucketName: 'my-vectors', client: { region: 'eu-central-1' } })
  .attach();
```

A collection is a vector index of the bucket (`my_docs` is `my-docs`); every metadata field is
filterable. S3 Vectors has no dot product: collections are `cosine` or `euclidean`.
