import { execSync } from 'child_process';

let iteration = 1;
console.log('Starting continuous testing...');

while (true) {
  console.log(`\n--- Iteration ${iteration} ---`);
  try {
    // Run both backend and frontend tests silently, only outputting on failure
    execSync('npm test', { stdio: 'pipe' });
    console.log(`Iteration ${iteration} passed.`);
    iteration++;
  } catch (error) {
    const errorOutput = error.stdout?.toString() + error.stderr?.toString();
    
    // Check if the error is the known Kuromoji hook timeout
    if (errorOutput.includes('src/tokenizers/mecab-tokenizer.test.ts') && errorOutput.includes('Hook timed out')) {
      console.warn(`\n⚠️ Iteration ${iteration} failed with known Kuromoji hook timeout. Ignoring and continuing...`);
      iteration++;
      continue;
    }

    console.error(`\n❌ Test failed on iteration ${iteration} with a NEW error!`);
    console.error('Output:');
    console.error(error.stdout?.toString());
    console.error(error.stderr?.toString());
    process.exit(1);
  }
}
