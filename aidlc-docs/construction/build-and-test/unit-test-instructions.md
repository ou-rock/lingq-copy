# Unit Test Execution

## Commands

```cmd
npm.cmd run test:backend
npm.cmd run test:frontend
```

## Current Result
- Backend: 40 test files, 577 tests passed.
- Frontend: 11 test files, 95 tests passed.
- Failures: 0.

## Non-blocking Output
The frontend suite emits expected diagnostic output for corrupted localStorage data and React `useLayoutEffect` server-render warnings; the related tests still pass.
