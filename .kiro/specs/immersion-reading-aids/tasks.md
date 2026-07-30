# Implementation Tasks: Immersion Reading Aids

## Task 1: Backend — Core Types and Pure Functions

- [x] 1.1 Add `ReadingAidType`, `ReadingAidMetadata`, and all annotation interfaces to `backend/src/types/index.ts`
- [x] 1.2 Create `backend/src/services/reading-aid-service.ts` with pure helper functions: `getAidsForLanguage`, `getLevelColor`, `getAidOpacity`, `computeBionicSplit`, `getPosColor`, `hasKanji`, `getToneColor`, `parseJyutpingSyllables`
- [x] 1.3 Implement `computeReadingAids` main function that orchestrates all aid computation for a token array
- [x] 1.4 Create morpheme lookup data structure (`Map<string, string[]>`) with initial German/Italian entries
- [x] 1.5 Write property-based tests for Properties 1-12 in `backend/src/services/reading-aid-service.test.ts` using fast-check

## Task 2: Backend — API Endpoint

- [x] 2.1 Create `backend/src/routes/reading-aids.ts` with `GET /api/lessons/:id/reading-aids` endpoint
- [x] 2.2 Parse `aids` query parameter (comma-separated), filter unknown aid types, validate lessonId
- [x] 2.3 Wire route into `backend/src/server.ts` (mount under `/api`)
- [x] 2.4 Handle error cases: 404 for missing lesson, empty aids array returns slim response
- [x] 2.5 Write unit tests for the API route (valid request, 404, empty aids, unknown aid types)

## Task 3: Frontend — Toggle State Persistence

- [x] 3.1 Create `frontend/src/utils/reading-aids-storage.ts` with `saveToggleStates` and `loadToggleStates` functions
- [x] 3.2 Implement localStorage error handling (corrupted data → defaults to all-enabled)
- [x] 3.3 Write unit tests for persistence round-trip and error handling edge cases

## Task 4: Frontend — ReadingAidPanel Component

- [x] 4.1 Create `frontend/src/components/Reader/ReadingAidPanel.tsx` with toggle switches grouped into "通用辅助" and "语言专属辅助" sections
- [x] 4.2 Implement collapse behavior: all aids disabled → collapse to icon button; click to expand
- [x] 4.3 Integrate with `loadToggleStates`/`saveToggleStates` for persistence
- [x] 4.4 Handle POS_Highlight default-to-disabled for Japanese first use
- [x] 4.5 Style the panel to fit within zen mode toolbar area (warm tones, minimal design)

## Task 5: Frontend — Token Rendering with Aid Overlays

- [x] 5.1 Create `frontend/src/components/Reader/TokenWithAids.tsx` component that renders a token with all applicable aid overlays
- [x] 5.2 Implement ruby annotation rendering (furigana above with `<ruby>/<rt>`, jyutping with tone colors, romanization below)
- [x] 5.3 Implement bionic bold rendering (split token text into bold + normal spans)
- [x] 5.4 Implement morpheme separator rendering (border-based visual separators)
- [x] 5.5 Implement POS underline rendering (2px solid bottom border with POS color)
- [x] 5.6 Implement level color background rendering
- [x] 5.7 Ensure line-height adapts when ruby annotations are present to prevent clipping

## Task 6: Frontend — API Integration and ReaderPage Wiring

- [x] 6.1 Add `getReadingAids` function to `frontend/src/api/client.ts`
- [x] 6.2 Integrate `ReadingAidPanel` into `ArticleArea` zen mode toolbar
- [x] 6.3 Fetch reading aids metadata when entering zen mode or toggling aids
- [x] 6.4 Pass aid metadata to `TokenWithAids` in zen mode rendering loop
- [x] 6.5 Handle re-render on toggle change within 100ms (local state update, no full re-fetch needed for visibility-only changes)
- [x] 6.6 Re-fetch aid metadata when word level changes (to get updated annotations respecting new visibility)

## Task 7: Install Dependencies and Final Integration

- [x] 7.1 Install `fast-check` as devDependency in backend package
- [x] 7.2 Run all property-based tests and verify 100+ iterations pass
- [x] 7.3 Run full backend test suite (`vitest --run`) to verify no regressions
- [x] 7.4 Manual integration test: open a lesson in zen mode, verify aids render correctly per language
- [x] 7.5 Verify performance: 2000-token lesson responds within 500ms
