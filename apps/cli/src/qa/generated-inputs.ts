export interface GeneratedInputs {
  firstName: string;
  lastName: string;
  sentence: string;
  email: string;
}

/** Reseed before drawing values so a case never depends on earlier cases. */
export async function generatedInputs(seed: number): Promise<GeneratedInputs> {
  const { faker } = await import('@faker-js/faker/locale/en');
  faker.seed(seed);
  const firstName = faker.person.firstName();
  const lastName = faker.person.lastName();
  return { firstName, lastName, sentence: faker.lorem.sentence(5), email: `qa+${seed}@example.test` };
}
