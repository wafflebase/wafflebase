# Template listing move — lessons

- A denormalized foreign key with ON DELETE CASCADE is a second owner of the
  row. Either keep it in step on every write that moves the source of truth,
  or do not cascade through it.
