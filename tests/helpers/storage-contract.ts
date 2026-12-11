import { describe, expect, test } from "bun:test";

import type { AppStores } from "../../src/worker/application/stores";
import { createAppId } from "../../src/worker/domain/ids";
import type { JsonValue } from "../../src/worker/domain/json";
import { timestampNow } from "../../src/worker/domain/time";
import type { StorageFactory, StoresUnderTest } from "./storage";

const NOW = "2026-01-02T03:04:05.000Z";
const LATER = "2026-01-02T04:04:05.000Z";

/**
 * Every promise the store interfaces make, as one suite, run once per driver.
 *
 * It takes a factory rather than reaching for one because that is the whole
 * point: a store that behaves differently on D1 than on a libsql file is a
 * store the two hosts do not share, and this is where that shows up. Nothing
 * in here may touch a driver-specific handle — `StoresUnderTest` deliberately
 * offers none.
 */
export function describeStorageContract(
  driver: string,
  createStorage: StorageFactory,
): void {
  async function withStorage(
    run: (storage: StoresUnderTest) => Promise<void>,
  ): Promise<void> {
    await run(await createStorage());
  }

  async function createUser(stores: AppStores, id = "user-1") {
    return stores.users.create({
      id,
      email: `${id}@example.test`,
      name: "Ada Lovelace",
      createdAt: NOW,
    });
  }

  async function createCourseSlice(stores: AppStores) {
    const instructor = await createUser(stores, "instructor-1");
    const student = await createUser(stores, "student-1");
    const course = await stores.courses.create({
      id: "course-1",
      title: "Intro Logic",
      createdById: instructor.id,
      createdAt: NOW,
    });

    await stores.courses.addMembership({
      id: "membership-instructor-1",
      courseId: course.id,
      userId: instructor.id,
      role: "instructor",
      status: "active",
      createdAt: NOW,
    });
    await stores.courses.addMembership({
      id: "membership-student-1",
      courseId: course.id,
      userId: student.id,
      role: "student",
      status: "active",
      createdAt: NOW,
    });

    return { course, instructor, student };
  }

  async function createContentRevision(stores: AppStores) {
    const { instructor } = await createCourseSlice(stores);
    const item = await stores.content.createItem({
      id: "content-item-1",
      ownerUserId: instructor.id,
      sourceFormat: "markdown",
      title: "Modus Ponens",
      createdAt: NOW,
    });
    const revision = await stores.content.createRevision({
      id: "content-revision-1",
      itemId: item.id,
      revisionNumber: 1,
      details: "First draft.",
      sourceFormat: "markdown",
      sourceText: "# Modus Ponens",
      contentHash: "sha256:first",
      compiled: { exercises: [{ id: "mp" }] },
      systemOrigins: {},
      createdById: instructor.id,
      createdAt: NOW,
    });

    return { instructor, item, revision };
  }

  async function createAssignmentSlice(stores: AppStores) {
    const { course, instructor, student } = await createCourseSlice(stores);
    const item = await stores.content.createItem({
      id: "content-item-1",
      ownerUserId: instructor.id,
      sourceFormat: "markdown",
      title: "Conditional Proof",
      createdAt: NOW,
    });
    const revision = await stores.content.createRevision({
      id: "content-revision-1",
      itemId: item.id,
      revisionNumber: 1,
      details: "",
      sourceFormat: "markdown",
      sourceText: "# Conditional Proof",
      contentHash: "sha256:conditional-proof",
      compiled: { exercises: [{ id: "cp" }] },
      systemOrigins: {},
      createdById: instructor.id,
      createdAt: NOW,
    });
    const assignment = await stores.assignments.create({
      id: "assignment-1",
      courseId: course.id,
      contentRevisionId: revision.id,
      title: "Homework 1",
      description: "Conditional proof practice.",
      assessmentMode: "graded",
      displayOrder: 0,
      availableFrom: null,
      dueAt: null,
      availableUntil: null,
      gradesVisibleAt: null,
      workVisibility: "with_grades",
      workVisibleAt: null,
      listed: true,
      maxAttempts: 1,
      timeLimitMinutes: null,
      createdById: instructor.id,
      createdAt: NOW,
    });

    return { assignment, instructor, student };
  }

  async function createAttemptSlice(stores: AppStores) {
    const { assignment, student } = await createAssignmentSlice(stores);
    const attempt = await stores.assessment.beginAttempt({
      id: "attempt-1",
      assignmentId: assignment.id,
      userId: student.id,
      openedAt: NOW,
      expiresAt: null,
      createdFrom: "student",
      maxAttempts: 1,
    });

    if (attempt === null) {
      throw new Error("Expected attempt to be created.");
    }

    return { attempt, student };
  }

  function answer(lines: readonly string[]): JsonValue {
    return { lines };
  }

  describe(`storage contracts (${driver})`, () => {
    test("app-generated IDs are UUIDv7-shaped and time sortable", () => {
      const early = createAppId(1_700_000_000_000);
      const late = createAppId(1_700_000_000_001);

      expect(early).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
      );
      expect(early < late).toBe(true);
      expect(timestampNow(new Date(NOW))).toBe(NOW);
    });

    test("migrations leave an empty database ready to query", async () => {
      await withStorage(async ({ stores }) => {
        // A missing row rather than a missing table: the query reaching SQLite
        // and coming back empty is the assertion. Asking `sqlite_master` for
        // the table by name would have said the same thing, but only on a
        // driver that hands out a raw binding.
        expect(await stores.users.getById("user-missing")).toBeNull();
        expect(
          await stores.assignments.getById("assignment-missing"),
        ).toBeNull();
      });
    });

    test("users and external identities can be created and read", async () => {
      await withStorage(async ({ stores }) => {
        const user = await stores.users.create({
          id: "user-1",
          email: "ada@example.test",
          name: "Ada Lovelace",
          createdAt: NOW,
        });
        const identity = await stores.users.createExternalIdentity({
          id: "identity-1",
          userId: user.id,
          provider: "native",
          providerSubject: "ada@example.test",
          createdAt: NOW,
        });

        await expect(stores.users.getById(user.id)).resolves.toEqual(user);
        await expect(stores.users.getByEmail(user.email)).resolves.toEqual(
          user,
        );

        // A bulk read answers for the ids that exist, once each, and says
        // nothing about the rest.
        const other = await createUser(stores, "user-2");

        expect(
          (
            await stores.users.listByIds([
              other.id,
              "user-missing",
              user.id,
              user.id,
            ])
          ).sort((left, right) => left.id.localeCompare(right.id)),
        ).toEqual([user, other]);
        await expect(stores.users.listByIds([])).resolves.toEqual([]);
        await expect(
          stores.users.getExternalIdentity("native", "ada@example.test"),
        ).resolves.toEqual(identity);

        // Verification is recorded once: the first proof sets the timestamp,
        // a later one is a no-op signalled by null.
        expect(user.emailVerifiedAt).toBeNull();

        const verified = await stores.users.markEmailVerified(user.id, NOW);

        expect(verified?.emailVerifiedAt).toBe(NOW);
        await expect(
          stores.users.markEmailVerified(user.id, "2026-01-03T03:04:05.000Z"),
        ).resolves.toBeNull();

        // Name, language and shortcuts are written together — one form, one row
        // update — and clearing the language back to null is meaningful: null
        // means "follow the request", not "chose English". Single keys start on.
        expect(user.locale).toBeNull();
        expect(user.singleKeyShortcuts).toBe(true);

        const localized = await stores.users.updateProfile(
          user.id,
          { locale: "de", name: "Ada Lovelace", singleKeyShortcuts: false },
          "2026-01-04T00:00:00.000Z",
        );

        expect(localized).toMatchObject({
          locale: "de",
          name: "Ada Lovelace",
          singleKeyShortcuts: false,
          updatedAt: "2026-01-04T00:00:00.000Z",
        });
        await expect(stores.users.getById(user.id)).resolves.toMatchObject({
          locale: "de",
          name: "Ada Lovelace",
          singleKeyShortcuts: false,
        });
        await expect(
          stores.users.updateProfile(
            user.id,
            { locale: null, name: null, singleKeyShortcuts: true },
            "2026-01-05T00:00:00.000Z",
          ),
        ).resolves.toMatchObject({
          locale: null,
          name: null,
          singleKeyShortcuts: true,
        });
        await expect(
          stores.users.updateProfile(
            "missing-user",
            { locale: "de", name: null, singleKeyShortcuts: true },
            NOW,
          ),
        ).resolves.toBeNull();

        // A name is only ever filled in, never written over — the blank test
        // lives in the statement, so an owner saving their profile between a
        // launch's read and its write keeps the name they typed. Whitespace
        // counts as blank: stored, it would render as nobody.
        const named = await stores.users.adoptName(
          user.id,
          "Augusta King",
          "2026-01-06T00:00:00.000Z",
        );

        expect(named).toMatchObject({
          name: "Augusta King",
          updatedAt: "2026-01-06T00:00:00.000Z",
        });
        await expect(
          stores.users.adoptName(user.id, "A. King", NOW),
        ).resolves.toBeNull();
        await stores.users.updateProfile(
          user.id,
          { locale: null, name: "   ", singleKeyShortcuts: true },
          NOW,
        );
        await expect(
          stores.users.adoptName(user.id, "Ada Lovelace", NOW),
        ).resolves.toMatchObject({ name: "Ada Lovelace" });
        await expect(
          stores.users.adoptName("missing-user", "Ada", NOW),
        ).resolves.toBeNull();

        // The student ID takes the opposite rule: the institution's latest
        // assertion wins, so a differing value writes over a stored one. Null
        // back means "already exactly this" (or no such user) — the no-op
        // signal that spares a row write on the common relaunch.
        expect(user.studentId).toBeNull();

        const adopted = await stores.users.adoptStudentId(
          user.id,
          "20261234",
          "2026-01-06T00:00:00.000Z",
        );

        expect(adopted).toMatchObject({
          studentId: "20261234",
          updatedAt: "2026-01-06T00:00:00.000Z",
        });
        await expect(
          stores.users.adoptStudentId(user.id, "20261234", NOW),
        ).resolves.toBeNull();
        await expect(
          stores.users.adoptStudentId(user.id, "99999999", NOW),
        ).resolves.toMatchObject({ studentId: "99999999" });
        await expect(
          stores.users.adoptStudentId("missing-user", "20261234", NOW),
        ).resolves.toBeNull();

        // The email swap is a compare-and-swap on the address the caller
        // read, and a taken address makes it a no-op rather than a unique
        // failure.
        const placeholder = await stores.users.create({
          id: "user-placeholder",
          email: "lti-user-placeholder@lti.invalid",
          name: null,
          createdAt: NOW,
        });
        const change = (
          id: string,
          from: string,
          to: string,
          updatedAt = NOW,
        ) =>
          stores.users.changeEmail(id, {
            from,
            to,
            source: "user",
            sourcePlatformId: null,
            verifiedAt: null,
            updatedAt,
            pendingUndo: "carry",
          });

        await expect(
          change(placeholder.id, placeholder.email, user.email),
        ).resolves.toBeNull();
        await expect(
          change(placeholder.id, "stale@lti.invalid", "fresh@example.test"),
        ).resolves.toBeNull();
        await expect(
          change(
            placeholder.id,
            placeholder.email,
            "fresh@example.test",
            "2026-01-07T00:00:00.000Z",
          ),
        ).resolves.toMatchObject({
          email: "fresh@example.test",
          emailVerifiedAt: null,
          updatedAt: "2026-01-07T00:00:00.000Z",
        });
        await expect(
          change("missing-user", placeholder.email, "other@example.test"),
        ).resolves.toBeNull();

        // Native sign-in is keyed by address, so the swap retires the old
        // address's native identity with it — and only when the swap takes.
        await stores.users.createExternalIdentity({
          id: "identity-fresh",
          userId: placeholder.id,
          provider: "native",
          providerSubject: "fresh@example.test",
          createdAt: NOW,
        });
        await expect(
          change(placeholder.id, "fresh@example.test", user.email),
        ).resolves.toBeNull();
        await expect(
          stores.users.getExternalIdentity("native", "fresh@example.test"),
        ).resolves.toMatchObject({ userId: placeholder.id });
        await expect(
          change(placeholder.id, "fresh@example.test", "newer@example.test"),
        ).resolves.toMatchObject({ email: "newer@example.test" });
        await expect(
          stores.users.getExternalIdentity("native", "fresh@example.test"),
        ).resolves.toBeNull();

        await expect(
          stores.users.deleteExternalIdentity(identity.id),
        ).resolves.toBe(true);
        await expect(
          stores.users.getExternalIdentity("native", "ada@example.test"),
        ).resolves.toBeNull();
        await expect(
          stores.users.deleteExternalIdentity(identity.id),
        ).resolves.toBe(false);
      });
    });

    test("an email change records its source and retires what the old address held", async () => {
      await withStorage(async ({ stores }) => {
        const platform = await stores.lti.createPlatform({
          id: "lti-platform-email",
          name: "Local Moodle",
          issuer: "https://lms.example.test",
          clientId: "client-email",
          authorizationEndpoint: "https://lms.example.test/auth",
          tokenEndpoint: "https://lms.example.test/token",
          jwksUri: "https://lms.example.test/jwks",
          createdAt: NOW,
        });
        const user = await stores.users.create({
          id: "user-email",
          email: "ada@example.test",
          emailSource: "lti",
          emailSourcePlatformId: platform.id,
          name: null,
          createdAt: NOW,
        });

        expect(user).toMatchObject({
          emailSource: "lti",
          emailSourcePlatformId: platform.id,
        });
        // A native sign-in's account is its holder's by default.
        await expect(
          stores.users.create({
            id: "user-native",
            email: "native@example.test",
            name: null,
            createdAt: NOW,
          }),
        ).resolves.toMatchObject({
          emailSource: "user",
          emailSourcePlatformId: null,
        });

        // A login link still out for the old address would otherwise make the
        // old mailbox a fresh account; one for another address is untouched.
        await stores.auth.createNativeLoginChallenge({
          id: "challenge-old",
          email: "ada@example.test",
          tokenHash: "hash-old",
          createdAt: NOW,
          expiresAt: "2026-01-09T00:00:00.000Z",
        });
        await stores.auth.createNativeLoginChallenge({
          id: "challenge-other",
          email: "native@example.test",
          tokenHash: "hash-other",
          createdAt: NOW,
          expiresAt: "2026-01-09T00:00:00.000Z",
        });

        // A refused swap cancels nothing.
        await expect(
          stores.users.changeEmail(user.id, {
            from: "ada@example.test",
            to: "native@example.test",
            source: "user",
            sourcePlatformId: null,
            verifiedAt: NOW,
            updatedAt: NOW,
            pendingUndo: "carry",
          }),
        ).resolves.toBeNull();
        await expect(stores.users.getById(user.id)).resolves.toMatchObject({
          emailSource: "lti",
        });

        await expect(
          stores.users.changeEmail(user.id, {
            from: "ada@example.test",
            to: "ada@new.example.test",
            source: "user",
            sourcePlatformId: null,
            verifiedAt: "2026-01-08T00:00:00.000Z",
            updatedAt: "2026-01-08T00:00:00.000Z",
            pendingUndo: "carry",
          }),
        ).resolves.toMatchObject({
          email: "ada@new.example.test",
          emailSource: "user",
          emailSourcePlatformId: null,
          emailVerifiedAt: "2026-01-08T00:00:00.000Z",
        });
        await expect(
          stores.auth.consumeNativeLoginChallenge("hash-old", NOW),
        ).resolves.toBeNull();
        await expect(
          stores.auth.consumeNativeLoginChallenge("hash-other", NOW),
        ).resolves.toMatchObject({ id: "challenge-other" });
      });
    });

    test("an identity's asserted email is a compare-and-set", async () => {
      await withStorage(async ({ stores }) => {
        const user = await stores.users.create({
          id: "user-asserted",
          email: "ada@example.test",
          name: null,
          createdAt: NOW,
        });
        const identity = await stores.users.createExternalIdentity({
          id: "identity-asserted",
          userId: user.id,
          provider: "lti",
          providerSubject: "platform:subject",
          createdAt: NOW,
        });

        expect(identity.assertedEmail).toBeNull();
        // The first recording, over nothing, counts as a change.
        await expect(
          stores.users.recordAssertedEmail(identity.id, "ada@example.test"),
        ).resolves.toBe(true);
        await expect(
          stores.users.recordAssertedEmail(identity.id, "ada@example.test"),
        ).resolves.toBe(false);
        await expect(
          stores.users.recordAssertedEmail(
            identity.id,
            "ada@new.example.test",
          ),
        ).resolves.toBe(true);
        await expect(
          stores.users.getExternalIdentity("lti", "platform:subject"),
        ).resolves.toMatchObject({ assertedEmail: "ada@new.example.test" });
        await expect(
          stores.users.recordAssertedEmail(
            "identity-missing",
            "x@example.test",
          ),
        ).resolves.toBe(false);

        // Created with one, the same address is no change.
        const seeded = await stores.users.createExternalIdentity({
          id: "identity-seeded",
          userId: user.id,
          provider: "lti",
          providerSubject: "platform:other",
          assertedEmail: "ada@example.test",
          createdAt: NOW,
        });

        await expect(
          stores.users.recordAssertedEmail(seeded.id, "ada@example.test"),
        ).resolves.toBe(false);

        // Forgetting is a compare-and-set too: a newer assertion stays.
        await stores.users.forgetAssertedEmail(
          seeded.id,
          "stale@example.test",
        );
        await expect(
          stores.users.recordAssertedEmail(seeded.id, "ada@example.test"),
        ).resolves.toBe(false);
        await stores.users.forgetAssertedEmail(seeded.id, "ada@example.test");
        await expect(
          stores.users.recordAssertedEmail(seeded.id, "ada@example.test"),
        ).resolves.toBe(true);
      });
    });

    test("email change links: the latest confirmation is live, used once, swept when expired", async () => {
      await withStorage(async ({ stores }) => {
        const user = await createUser(stores, "user-links");
        const link = {
          kind: "confirm" as const,
          userId: user.id,
          fromEmail: user.email,
          toEmail: "new@example.test",
          restoreSource: null,
          restorePlatformId: null,
          createdAt: NOW,
          expiresAt: "2026-01-03T00:00:00.000Z",
        };

        await stores.emailChanges.create({ ...link, tokenHash: "confirm-1" });
        // A second request supersedes the first.
        await stores.emailChanges.create({
          ...link,
          toEmail: "newer@example.test",
          tokenHash: "confirm-2",
        });

        await expect(
          stores.emailChanges.get("confirm-1", "confirm", NOW),
        ).resolves.toBeNull();
        // Asked for as the wrong kind, a link is no link.
        await expect(
          stores.emailChanges.get("confirm-2", "undo", NOW),
        ).resolves.toBeNull();
        await expect(
          stores.emailChanges.get("confirm-2", "confirm", NOW),
        ).resolves.toMatchObject({ toEmail: "newer@example.test" });
        await expect(
          stores.emailChanges.consume("confirm-2", "confirm", NOW),
        ).resolves.toMatchObject({ toEmail: "newer@example.test" });
        await expect(
          stores.emailChanges.consume("confirm-2", "confirm", NOW),
        ).resolves.toBeNull();

        // Past its expiry a link neither reads nor holds an address, and the
        // next insert sweeps it.
        await stores.emailChanges.create({
          ...link,
          kind: "undo",
          fromEmail: "held@example.test",
          restoreSource: "user",
          tokenHash: "undo-1",
        });
        await expect(
          stores.emailChanges.findPendingUndo("held@example.test", NOW),
        ).resolves.toMatchObject({ userId: user.id });

        const later = "2026-01-04T00:00:00.000Z";

        await expect(
          stores.emailChanges.findPendingUndo("held@example.test", later),
        ).resolves.toBeNull();
        await expect(
          stores.emailChanges.consume("undo-1", "undo", later),
        ).resolves.toBeNull();
      });
    });

    test("a reissued undo link keeps its expiry, and the old token stops working", async () => {
      await withStorage(async ({ stores }) => {
        const user = await createUser(stores, "user-reissue");

        await stores.emailChanges.create({
          kind: "undo",
          userId: user.id,
          fromEmail: "old@example.test",
          toEmail: user.email,
          restoreSource: "lti",
          restorePlatformId: null,
          createdAt: NOW,
          expiresAt: "2026-01-09T00:00:00.000Z",
          tokenHash: "undo-old",
        });

        await expect(
          stores.emailChanges.reissueUndo(
            "old@example.test",
            "undo-new",
            NOW,
          ),
        ).resolves.toMatchObject({
          expiresAt: "2026-01-09T00:00:00.000Z",
          restoreSource: "lti",
        });
        await expect(
          stores.emailChanges.get("undo-old", "undo", NOW),
        ).resolves.toBeNull();
        await expect(
          stores.emailChanges.get("undo-new", "undo", NOW),
        ).resolves.toMatchObject({ fromEmail: "old@example.test" });
        await expect(
          stores.emailChanges.reissueUndo("none@example.test", "x", NOW),
        ).resolves.toBeNull();
      });
    });

    test("an address held by a pending undo is kept for its account, and moving back to it uses the undo up", async () => {
      await withStorage(async ({ stores }) => {
        const holder = await createUser(stores, "user-holder");
        const other = await createUser(stores, "user-other");
        const held = {
          kind: "undo" as const,
          userId: holder.id,
          fromEmail: "held@example.test",
          toEmail: holder.email,
          restoreSource: "user" as const,
          restorePlatformId: null,
          createdAt: NOW,
          expiresAt: "2026-01-09T00:00:00.000Z",
        };

        await stores.emailChanges.create({ ...held, tokenHash: "undo-held" });

        const change = {
          to: "held@example.test",
          source: "user" as const,
          sourcePlatformId: null,
          verifiedAt: null,
          updatedAt: NOW,
        };

        // Not for another account…
        await expect(
          stores.users.changeEmail(other.id, {
            ...change,
            from: other.email,
            pendingUndo: "carry",
          }),
        ).resolves.toBeNull();
        // …but for the account it is held for, which is what an undo does.
        await expect(
          stores.users.changeEmail(holder.id, {
            ...change,
            from: holder.email,
            pendingUndo: "carry",
          }),
        ).resolves.toMatchObject({ email: "held@example.test" });
        // Back at the address the undo would restore, the undo is used up,
        // and the hold with it.
        await expect(
          stores.emailChanges.get("undo-held", "undo", NOW),
        ).resolves.toBeNull();

        // A hold that has lapsed keeps nobody out.
        await stores.emailChanges.create({
          ...held,
          fromEmail: "lapsed@example.test",
          expiresAt: NOW,
          tokenHash: "undo-lapsed",
        });
        await expect(
          stores.users.changeEmail(other.id, {
            ...change,
            from: other.email,
            to: "lapsed@example.test",
            updatedAt: "2026-01-02T03:04:06.000Z",
            pendingUndo: "carry",
          }),
        ).resolves.toMatchObject({ email: "lapsed@example.test" });
      });
    });

    test("a later change carries the account's undo forward, and an administrator's cancels it", async () => {
      await withStorage(async ({ stores }) => {
        const user = await createUser(stores, "user-carry");
        const undo = {
          kind: "undo" as const,
          userId: user.id,
          fromEmail: "first@example.test",
          toEmail: user.email,
          restoreSource: "lti" as const,
          restorePlatformId: null,
          createdAt: NOW,
          expiresAt: "2026-01-09T00:00:00.000Z",
        };
        const confirm = {
          ...undo,
          kind: "confirm" as const,
          fromEmail: user.email,
          toEmail: "asked@example.test",
          restoreSource: null,
        };

        await stores.emailChanges.create({
          ...undo,
          tokenHash: "undo-first",
        });
        await stores.emailChanges.create({
          ...confirm,
          tokenHash: "confirm-pending",
        });
        // The account has an undo pending, so a second is not stored.
        await expect(
          stores.emailChanges.create({
            ...undo,
            fromEmail: user.email,
            toEmail: "second@example.test",
            tokenHash: "undo-second",
          }),
        ).resolves.toBeNull();

        const change = {
          source: "user" as const,
          sourcePlatformId: null,
          verifiedAt: null,
          updatedAt: NOW,
          pendingUndo: "carry" as const,
        };

        await expect(
          stores.users.changeEmail(user.id, {
            ...change,
            from: user.email,
            to: "second@example.test",
          }),
        ).resolves.toMatchObject({ email: "second@example.test" });
        // Still the earliest address, and now from where the account is.
        await expect(
          stores.emailChanges.get("undo-first", "undo", NOW),
        ).resolves.toMatchObject({
          fromEmail: "first@example.test",
          restoreSource: "lti",
          toEmail: "second@example.test",
        });
        // A confirmation from the old address does not outlive the change.
        await expect(
          stores.emailChanges.get("confirm-pending", "confirm", NOW),
        ).resolves.toBeNull();

        // A refused change — here, a repeat of the one just made — leaves
        // everything as it was.
        await expect(
          stores.users.changeEmail(user.id, {
            ...change,
            from: user.email,
            to: "second@example.test",
            pendingUndo: "cancel",
          }),
        ).resolves.toBeNull();
        await expect(
          stores.emailChanges.get("undo-first", "undo", NOW),
        ).resolves.toMatchObject({ toEmail: "second@example.test" });

        await expect(
          stores.users.changeEmail(user.id, {
            ...change,
            source: "admin",
            from: "second@example.test",
            to: "recovered@example.test",
            pendingUndo: "cancel",
          }),
        ).resolves.toMatchObject({ email: "recovered@example.test" });
        await expect(
          stores.emailChanges.get("undo-first", "undo", NOW),
        ).resolves.toBeNull();
      });
    });

    test("a reissue re-keys only the newest undo holding an address", async () => {
      await withStorage(async ({ stores }) => {
        const first = await createUser(stores, "user-first");
        const second = await createUser(stores, "user-second");
        const undo = {
          kind: "undo" as const,
          fromEmail: "shared@example.test",
          restoreSource: "user" as const,
          restorePlatformId: null,
          expiresAt: "2026-01-09T00:00:00.000Z",
        };

        await stores.emailChanges.create({
          ...undo,
          userId: first.id,
          toEmail: first.email,
          createdAt: NOW,
          tokenHash: "undo-older",
        });
        await stores.emailChanges.create({
          ...undo,
          userId: second.id,
          toEmail: second.email,
          createdAt: "2026-01-02T03:04:06.000Z",
          tokenHash: "undo-newer",
        });

        await expect(
          stores.emailChanges.reissueUndo(
            "shared@example.test",
            "undo-reissued",
            "2026-01-02T03:04:06.000Z",
          ),
        ).resolves.toMatchObject({ userId: second.id });
        await expect(
          stores.emailChanges.get("undo-older", "undo", NOW),
        ).resolves.toMatchObject({ userId: first.id });
      });
    });

    test("an account can be signed out everywhere", async () => {
      await withStorage(async ({ stores }) => {
        const user = await createUser(stores, "user-sessions");
        const other = await createUser(stores, "user-kept");
        const session = (tokenHash: string, userId: string) =>
          stores.auth.createSession({
            tokenHash,
            userId,
            csrfTokenHash: `${tokenHash}-csrf`,
            createdAt: NOW,
            expiresAt: "2026-02-01T00:00:00.000Z",
          });

        await session("session-a", user.id);
        await session("session-b", user.id);
        await session("session-c", other.id);
        await stores.auth.revokeSessionsForUser(user.id, NOW);

        await expect(
          stores.auth.getValidSession("session-a", NOW),
        ).resolves.toBeNull();
        await expect(
          stores.auth.getValidSession("session-b", NOW),
        ).resolves.toBeNull();
        await expect(
          stores.auth.getValidSession("session-c", NOW),
        ).resolves.toMatchObject({ userId: other.id });
      });
    });

    test("login rate limit hits count per bucket, with the oldest, and prune by age", async () => {
      await withStorage(async ({ stores }) => {
        const older = "2026-01-02T03:00:00.000Z";

        await stores.auth.recordLoginRateLimitHits(
          [
            { id: "hit-1", bucket: "email:a", createdAt: older },
            { id: "hit-2", bucket: "email:a", createdAt: NOW },
            { id: "hit-3", bucket: "ip:x", createdAt: NOW },
          ],
          older,
        );

        // A grouped count, which is the one query shape in here that a driver
        // could plausibly disagree about: buckets with no hits are absent
        // rather than zero, hits before `since` do not count, and the oldest
        // is the oldest of those that do.
        await expect(
          stores.auth.countLoginRateLimitHits(
            ["email:a", "ip:x", "ip:y"],
            NOW,
          ),
        ).resolves.toEqual({
          "email:a": { hits: 1, oldest: NOW },
          "ip:x": { hits: 1, oldest: NOW },
        });
        await expect(
          stores.auth.countLoginRateLimitHits(["email:a"], older),
        ).resolves.toEqual({ "email:a": { hits: 2, oldest: older } });
        await expect(
          stores.auth.countLoginRateLimitHits([], older),
        ).resolves.toEqual({});

        // The prune rides along with the next write, so the older hit goes.
        await stores.auth.recordLoginRateLimitHits(
          [{ id: "hit-4", bucket: "email:a", createdAt: LATER }],
          NOW,
        );

        await expect(
          stores.auth.countLoginRateLimitHits(["email:a"], older),
        ).resolves.toEqual({ "email:a": { hits: 2, oldest: NOW } });
      });
    });

    test("expired sessions are swept when the next one is created", async () => {
      await withStorage(async ({ stores }) => {
        const user = await createUser(stores);

        await stores.auth.createSession({
          tokenHash: "session-stale",
          userId: user.id,
          csrfTokenHash: "csrf-stale",
          createdAt: NOW,
          expiresAt: LATER,
        });
        await stores.auth.createSession({
          tokenHash: "session-live",
          userId: user.id,
          csrfTokenHash: "csrf-live",
          createdAt: NOW,
          expiresAt: "2026-01-03T03:04:05.000Z",
        });

        // The sweep rides along with the next sign-in, like the rate-limit
        // prune above: creating a session at LATER deletes every row whose
        // expiry has passed by then, and only those.
        await stores.auth.createSession({
          tokenHash: "session-next",
          userId: user.id,
          csrfTokenHash: "csrf-next",
          createdAt: LATER,
          expiresAt: "2026-01-03T04:04:05.000Z",
        });

        // Revocation is the probe that tells a deleted row from a merely
        // expired one — it matches on the hash alone, expiry and all.
        await expect(
          stores.auth.revokeSession("session-stale", LATER),
        ).resolves.toBeNull();
        await expect(
          stores.auth.revokeSession("session-live", LATER),
        ).resolves.not.toBeNull();
        await expect(
          stores.auth.getValidSession("session-next", LATER),
        ).resolves.not.toBeNull();
      });
    });

    test("a login challenge can be read without consuming it", async () => {
      await withStorage(async ({ stores }) => {
        await stores.auth.createNativeLoginChallenge({
          id: "challenge-read",
          email: "ada@example.test",
          tokenHash: "challenge-read-hash",
          createdAt: NOW,
          expiresAt: LATER,
        });

        // Reading twice: the page a mail scanner opens must leave the link
        // for the reader.
        for (let read = 0; read < 2; read += 1) {
          await expect(
            stores.auth.getNativeLoginChallenge("challenge-read-hash", NOW),
          ).resolves.toMatchObject({ email: "ada@example.test" });
        }

        await expect(
          stores.auth.getNativeLoginChallenge("challenge-read-hash", LATER),
        ).resolves.toBeNull();
        await expect(
          stores.auth.consumeNativeLoginChallenge("challenge-read-hash", NOW),
        ).resolves.not.toBeNull();
        await expect(
          stores.auth.getNativeLoginChallenge("challenge-read-hash", NOW),
        ).resolves.toBeNull();
      });
    });

    test("expired login challenges are swept when the next one is created", async () => {
      await withStorage(async ({ stores }) => {
        const challenge = (
          id: string,
          createdAt: string,
          expiresAt: string,
        ) =>
          stores.auth.createNativeLoginChallenge({
            id,
            email: "ada@example.test",
            tokenHash: `${id}-hash`,
            createdAt,
            expiresAt,
          });

        await challenge("challenge-stale", NOW, LATER);
        await challenge("challenge-live", NOW, "2026-01-02T05:04:05.000Z");
        // Consumed rows expire like any other: marking one is not deleting it,
        // and until this sweep nothing ever did.
        await challenge("challenge-used", NOW, LATER);
        await stores.auth.consumeNativeLoginChallenge(
          "challenge-used-hash",
          NOW,
        );

        // The sweep rides along with the next email sent, like the session
        // sweep above: a challenge created at LATER deletes every row whose
        // expiry has passed by then, consumed or not, and only those.
        await challenge("challenge-next", LATER, "2026-01-02T05:04:05.000Z");

        // Consuming at a backdated clock is the probe: a row that merely
        // expired would still answer to a `consumedAt` before its expiry, so
        // a null here is a row that is gone.
        await expect(
          stores.auth.consumeNativeLoginChallenge(
            "challenge-stale-hash",
            NOW,
          ),
        ).resolves.toBeNull();
        await expect(
          stores.auth.consumeNativeLoginChallenge(
            "challenge-live-hash",
            LATER,
          ),
        ).resolves.not.toBeNull();
        await expect(
          stores.auth.consumeNativeLoginChallenge(
            "challenge-next-hash",
            LATER,
          ),
        ).resolves.not.toBeNull();
      });
    });

    test("platform capabilities and audit events can be stored", async () => {
      await withStorage(async ({ stores }) => {
        const admin = await createUser(stores, "admin-1");
        const target = await createUser(stores, "target-1");
        const grant = await stores.platformCapabilities.grant({
          capability: "course_creator",
          grantedAt: NOW,
          grantedById: admin.id,
          id: "capability-grant-1",
          userId: target.id,
        });
        const audit = await stores.adminAudit.append({
          action: "admin.grant_platform_capability",
          actorUserId: admin.id,
          createdAt: NOW,
          id: "audit-event-1",
          metadata: { capability: "course_creator" },
          requestId: "request-1",
          targetCourseId: null,
          targetUserId: target.id,
        });

        await expect(
          stores.platformCapabilities.listActiveForUser(target.id),
        ).resolves.toEqual([grant]);
        await expect(
          stores.platformCapabilities.hasAnyActiveSiteAdmin(),
        ).resolves.toBe(false);
        await expect(stores.adminAudit.listRecent(10)).resolves.toEqual([
          audit,
        ]);

        const revoked = await stores.platformCapabilities.revoke({
          capability: "course_creator",
          revokedAt: "2026-01-02T04:04:05.000Z",
          userId: target.id,
        });

        expect(revoked?.revokedAt).toBe("2026-01-02T04:04:05.000Z");
        await expect(
          stores.platformCapabilities.listActiveForUser(target.id),
        ).resolves.toEqual([]);
      });
    });

    test("site settings read their default until set, and keep the last write", async () => {
      await withStorage(async ({ stores }) => {
        const admin = await createUser(stores, "admin-1");

        await expect(stores.siteSettings.read()).resolves.toEqual({
          about: null,
          nativeRegistration: "public",
        });

        await stores.siteSettings.setNativeRegistration({
          updatedAt: NOW,
          updatedById: admin.id,
          value: "link_only",
        });
        await stores.siteSettings.setNativeRegistration({
          updatedAt: LATER,
          updatedById: admin.id,
          value: "lms_only",
        });

        await expect(stores.siteSettings.read()).resolves.toEqual({
          about: null,
          nativeRegistration: "lms_only",
        });
      });
    });

    test("the About page is kept beside the other settings, and clearing it removes it", async () => {
      await withStorage(async ({ stores }) => {
        const admin = await createUser(stores, "admin-1");
        const page = { html: "<p>Impressum</p>", source: "Impressum" };

        await stores.siteSettings.setNativeRegistration({
          updatedAt: NOW,
          updatedById: admin.id,
          value: "link_only",
        });
        await stores.siteSettings.setAboutPage({
          updatedAt: NOW,
          updatedById: admin.id,
          value: { html: "<p>First</p>", source: "First" },
        });
        await stores.siteSettings.setAboutPage({
          updatedAt: LATER,
          updatedById: admin.id,
          value: page,
        });

        await expect(stores.siteSettings.read()).resolves.toEqual({
          about: page,
          nativeRegistration: "link_only",
        });

        await stores.siteSettings.setAboutPage({
          updatedAt: LATER,
          updatedById: admin.id,
          value: null,
        });

        await expect(stores.siteSettings.read()).resolves.toEqual({
          about: null,
          nativeRegistration: "link_only",
        });
      });
    });

    test("courses and memberships can be created and read", async () => {
      await withStorage(async ({ stores }) => {
        const { course, instructor, student } =
          await createCourseSlice(stores);
        const instructorMembership = await stores.courses.getMembership(
          course.id,
          instructor.id,
        );
        const studentMembership = await stores.courses.getMembership(
          course.id,
          student.id,
        );
        const memberships = await stores.courses.listMembershipsForCourse(
          course.id,
        );
        const listedCourses = await stores.courses.listForUser(student.id);

        await expect(stores.courses.getById(course.id)).resolves.toEqual(
          course,
        );
        await expect(
          stores.courses.listByIds([course.id, "course-missing", course.id]),
        ).resolves.toEqual([course]);
        await expect(stores.courses.listByIds([])).resolves.toEqual([]);
        expect(instructorMembership?.role).toBe("instructor");
        expect(studentMembership?.role).toBe("student");
        expect(memberships.map((membership) => membership.userId)).toEqual([
          instructor.id,
          student.id,
        ]);
        if (studentMembership === null) {
          throw new Error("Expected student membership.");
        }

        expect(listedCourses).toEqual([
          { course, membership: studentMembership },
        ]);

        const dropped = await stores.courses.updateMembershipStatus({
          courseId: course.id,
          membershipId: studentMembership.id,
          status: "dropped",
          updatedAt: NOW,
        });

        expect(dropped?.status).toBe("dropped");

        const link = await stores.courses.createEnrollmentLink({
          id: "enrollment-link-1",
          courseId: course.id,
          tokenHash: "enrollment-token-hash-1",
          createdById: instructor.id,
          createdAt: NOW,
          expiresAt: "2027-01-02T03:04:05.000Z",
        });

        await expect(
          stores.courses.getValidEnrollmentLink(
            "enrollment-token-hash-1",
            NOW,
          ),
        ).resolves.toEqual(link);

        await stores.courses.revokeEnrollmentLink({
          courseId: course.id,
          linkId: link.id,
          revokedAt: NOW,
        });
        await expect(
          stores.courses.getValidEnrollmentLink(
            "enrollment-token-hash-1",
            NOW,
          ),
        ).resolves.toBeNull();
      });
    });

    test("a course description is kept, read wherever the course is, and cleared", async () => {
      await withStorage(async ({ stores }) => {
        const { course, student } = await createCourseSlice(stores);

        expect(course.description).toBeNull();

        const description = {
          html: "<p>Office hours: Tuesdays.</p>",
          source: "Office hours: Tuesdays.",
        };
        const described = await stores.courses.setDescription({
          description,
          id: course.id,
          updatedAt: NOW,
        });

        expect(described?.description).toEqual(description);
        await expect(stores.courses.getById(course.id)).resolves.toEqual(
          described,
        );
        expect(
          (await stores.courses.listForUser(student.id))[0]?.course
            .description,
        ).toEqual(description);

        // A clone is created with its source's description.
        const copy = await stores.courses.create({
          createdAt: NOW,
          createdById: course.createdById,
          description,
          id: "course-description-copy",
          title: "Copy",
        });

        expect(copy.description).toEqual(description);

        const cleared = await stores.courses.setDescription({
          description: null,
          id: course.id,
          updatedAt: NOW,
        });

        expect(cleared?.description).toBeNull();
        await expect(
          stores.courses.setDescription({
            description,
            id: "course-missing",
            updatedAt: NOW,
          }),
        ).resolves.toBeNull();
      });
    });

    test("a revision keeps its theory origins, and they are read in bulk", async () => {
      await withStorage(async ({ stores }) => {
        const { instructor, item, revision } =
          await createContentRevision(stores);
        const origins = {
          logic: { hash: "sha256:theory", src: "/theories/carnap-prop.mm0" },
        };
        const second = await stores.content.createRevision({
          id: "content-revision-2",
          itemId: item.id,
          revisionNumber: 2,
          details: "",
          sourceFormat: "markdown",
          sourceText: "# Modus Ponens\n\nWith a theory.",
          contentHash: "sha256:second",
          compiled: { exercises: [] },
          systemOrigins: origins,
          createdById: instructor.id,
          createdAt: NOW,
        });
        const other = await stores.content.createItem({
          id: "content-item-2",
          ownerUserId: instructor.id,
          sourceFormat: "mm0",
          title: "A theory",
          createdAt: NOW,
        });
        const otherRevision = await stores.content.createRevision({
          id: "content-revision-3",
          itemId: other.id,
          revisionNumber: 1,
          details: "",
          sourceFormat: "mm0",
          sourceText: "provable sort wff;",
          contentHash: "sha256:third",
          compiled: { kind: "mm0" },
          systemOrigins: {},
          createdById: instructor.id,
          createdAt: NOW,
        });

        expect(second.systemOrigins).toEqual(origins);
        expect(
          (await stores.content.getRevision(second.id))?.systemOrigins,
        ).toEqual(origins);
        expect(
          (await stores.content.listRevisionsForItem(item.id))[0]
            ?.systemOrigins,
        ).toEqual(origins);

        // One row per item, the latest; an id named twice is one row.
        const latest = await stores.content.latestRevisionsForItems([
          item.id,
          other.id,
          item.id,
          "content-item-missing",
        ]);

        expect(latest.map((one) => one.id).sort()).toEqual([
          second.id,
          otherRevision.id,
        ]);
        expect(
          latest.find((one) => one.id === second.id)?.systemOrigins,
        ).toEqual(origins);

        // Newest first within an item.
        expect(
          (await stores.content.listRevisionsForItems([item.id, other.id]))
            .filter((one) => one.itemId === item.id)
            .map((one) => one.id),
        ).toEqual([second.id, revision.id]);
        expect(
          (
            await stores.content.listRevisionSummaries([
              revision.id,
              "content-revision-missing",
            ])
          ).map((one) => one.id),
        ).toEqual([revision.id]);
        expect(
          (await stores.content.listItemsByIds([other.id, item.id]))
            .map((one) => one.id)
            .sort(),
        ).toEqual([item.id, other.id]);
        expect(await stores.content.latestRevisionsForItems([])).toEqual([]);
      });
    });

    test("content revisions are immutable and ordered", async () => {
      await withStorage(async ({ stores }) => {
        const { instructor, item, revision } =
          await createContentRevision(stores);
        const secondRevision = await stores.content.createRevision({
          id: "content-revision-2",
          itemId: item.id,
          revisionNumber: 2,
          details: "Reworded the second step.",
          sourceFormat: "markdown",
          sourceText: "# Modus Ponens\n\nEdited.",
          contentHash: "sha256:second",
          compiled: { exercises: [{ id: "mp" }, { id: "mp-2" }] },
          systemOrigins: {},
          createdById: instructor.id,
          createdAt: NOW,
        });

        await expect(stores.content.getItem(item.id)).resolves.toEqual(item);
        await expect(
          stores.content.getRevision(revision.id),
        ).resolves.toEqual(revision);
        await expect(
          stores.content.createRevision({
            id: "content-revision-duplicate",
            itemId: item.id,
            revisionNumber: 1,
            details: "",
            sourceFormat: "markdown",
            sourceText: "# Duplicate",
            contentHash: "sha256:duplicate",
            compiled: { exercises: [] },
            systemOrigins: {},
            createdById: instructor.id,
            createdAt: NOW,
          }),
        ).rejects.toThrow();
        // Newest first: the second revision leads, and the order is the store's
        // promise rather than an accident of insertion.
        const history = await stores.content.listRevisionsForItem(item.id);

        expect(history.map((entry) => entry.id)).toEqual([
          secondRevision.id,
          revision.id,
        ]);
        // Every column but the two that grow: a strict equality, so a source
        // or an artifact creeping back into the listing fails here.
        expect(history[0]).toEqual({
          id: secondRevision.id,
          itemId: item.id,
          revisionNumber: 2,
          details: "Reworded the second step.",
          sharing: "private",
          shareSource: false,
          sourceFormat: "markdown",
          contentHash: "sha256:second",
          systemOrigins: {},
          createdById: instructor.id,
          createdAt: NOW,
        });
      });
    });

    test("a revision's note is rewritten without touching what it says", async () => {
      await withStorage(async ({ stores }) => {
        const { item, revision } = await createContentRevision(stores);
        const updated = await stores.content.updateRevisionDetails({
          id: revision.id,
          details: "Fixed a typo in the prompt.",
        });

        // Only the note moves: the source, the artifact, the hash and the
        // sharing are the revision's own, and the item's `updatedAt` orders the
        // library by content changes, which this is not.
        expect(updated).toEqual({
          ...revision,
          details: "Fixed a typo in the prompt.",
        });
        await expect(
          stores.content.getRevision(revision.id),
        ).resolves.toEqual(updated);
        await expect(stores.content.getItem(item.id)).resolves.toEqual(item);
      });
    });

    test("the next revision's slot is one aggregate, not the history", async () => {
      await withStorage(async ({ stores }) => {
        const { instructor } = await createCourseSlice(stores);
        const item = await stores.content.createItem({
          id: "content-item-1",
          ownerUserId: instructor.id,
          sourceFormat: "markdown",
          title: "Modus Ponens",
          createdAt: NOW,
        });

        // An item with no revisions yet: the first number, nothing saved.
        await expect(
          stores.content.nextRevisionSlot(item.id, "sha256:first"),
        ).resolves.toEqual({ revisionNumber: 1, sourceAlreadySaved: false });

        for (const [revisionNumber, contentHash] of [
          [1, "sha256:first"],
          [2, "sha256:second"],
        ] as const) {
          await stores.content.createRevision({
            id: `content-revision-${revisionNumber}`,
            itemId: item.id,
            revisionNumber,
            details: "",
            sourceFormat: "markdown",
            sourceText: `# Draft ${revisionNumber}`,
            contentHash,
            compiled: { exercises: [] },
            systemOrigins: {},
            createdById: instructor.id,
            createdAt: NOW,
          });
        }

        // One past the highest, and the hash is found wherever in the history
        // it sits — the first revision's, not only the latest one's.
        await expect(
          stores.content.nextRevisionSlot(item.id, "sha256:first"),
        ).resolves.toEqual({ revisionNumber: 3, sourceAlreadySaved: true });
        await expect(
          stores.content.nextRevisionSlot(item.id, "sha256:third"),
        ).resolves.toEqual({ revisionNumber: 3, sourceAlreadySaved: false });
        // Another item's hash is another item's business.
        const other = await stores.content.createItem({
          id: "content-item-2",
          ownerUserId: instructor.id,
          sourceFormat: "markdown",
          title: "Modus Tollens",
          createdAt: NOW,
        });

        await expect(
          stores.content.nextRevisionSlot(other.id, "sha256:first"),
        ).resolves.toEqual({ revisionNumber: 1, sourceAlreadySaved: false });
      });
    });

    test("archiving a content item is a flag on the item alone", async () => {
      await withStorage(async ({ stores }) => {
        const { item, revision } = await createContentRevision(stores);
        const archived = await stores.content.setItemArchived({
          archivedAt: "2026-02-01T00:00:00.000Z",
          id: item.id,
        });

        // `updatedAt` orders the library by when the content last changed,
        // and archiving is not a change to the content.
        expect(archived).toEqual({
          ...item,
          archivedAt: "2026-02-01T00:00:00.000Z",
        });
        await expect(stores.content.getItem(item.id)).resolves.toEqual(
          archived,
        );
        // The revision is untouched: an assignment or a shared address still
        // resolves it exactly as before.
        await expect(
          stores.content.getRevision(revision.id),
        ).resolves.toEqual(revision);

        await expect(
          stores.content.setItemArchived({ archivedAt: null, id: item.id }),
        ).resolves.toEqual(item);
        await expect(
          stores.content.setItemArchived({
            archivedAt: "2026-02-01T00:00:00.000Z",
            id: "content-item-nobody-made",
          }),
        ).resolves.toBeNull();
      });
    });

    test("renaming a content item changes its title alone", async () => {
      await withStorage(async ({ stores }) => {
        const { item, revision } = await createContentRevision(stores);
        const renamed = await stores.content.setItemTitle({
          id: item.id,
          title: "Conditional Proof",
        });

        // As with archiving, `updatedAt` stays: a rename is not a change to
        // the content, and the item keeps its place in the library.
        expect(renamed).toEqual({ ...item, title: "Conditional Proof" });
        await expect(stores.content.getItem(item.id)).resolves.toEqual(
          renamed,
        );
        await expect(
          stores.content.getRevision(revision.id),
        ).resolves.toEqual(revision);
        await expect(
          stores.content.setItemTitle({
            id: "content-item-nobody-made",
            title: "Nothing",
          }),
        ).resolves.toBeNull();
      });
    });

    test("a revision is deleted only when nothing depends on it", async () => {
      await withStorage(async ({ stores }) => {
        // `content-revision-1` is placed by `assignment-1`.
        const { attempt, student } = await createAttemptSlice(stores);
        const [placed] = await stores.content.listRevisionSummaries([
          "content-revision-1",
        ]);
        const lessonRevision = async (
          id: string,
          revisionNumber: number,
          systemOrigins: Record<string, { hash: string; src: string }> = {},
          itemId = "content-item-1",
        ) =>
          stores.content.createRevision({
            id,
            itemId,
            revisionNumber,
            details: "",
            sourceFormat: "markdown",
            sourceText: `# ${id}`,
            contentHash: `sha256:${id}`,
            compiled: { exercises: [] },
            systemOrigins,
            createdById: "instructor-1",
            createdAt: NOW,
          });
        const submittedAgainst = await lessonRevision("rev-submitted", 2);
        const unused = await lessonRevision("rev-unused", 3);
        const shared = await lessonRevision("rev-shared", 4);

        // A submission made against a revision no assignment places any
        // more — a draft repointed after somebody tried it.
        await stores.assessment.appendSubmission({
          id: "submission-1",
          attemptId: attempt.id,
          userId: student.id,
          contentRevisionId: submittedAgainst.id,
          exerciseId: "cp",
          idempotencyKey: null,
          answer: answer(["P"]),
          submittedAt: NOW,
        });
        await stores.content.updateRevisionSharing({
          id: shared.id,
          sharing: "public",
          shareSource: false,
        });

        expect(placed?.id).toBe("content-revision-1");
        expect(
          [
            ...(await stores.content.listReferencedRevisionIds([
              "content-revision-1",
              submittedAgainst.id,
              unused.id,
              shared.id,
            ])),
          ].sort(),
        ).toEqual(["content-revision-1", submittedAgainst.id].sort());
        await expect(
          stores.content.listReferencedRevisionIds([]),
        ).resolves.toEqual([]);

        const remove = (id: string) =>
          stores.content.deleteUnusedRevision({ hostedAt: null, id });

        await expect(remove("content-revision-1")).resolves.toBe(false);
        await expect(remove(submittedAgainst.id)).resolves.toBe(false);
        await expect(remove(shared.id)).resolves.toBe(false);
        await expect(remove("content-revision-nobody-made")).resolves.toBe(
          false,
        );
        await expect(remove(unused.id)).resolves.toBe(true);
        await expect(
          stores.content.getRevision(unused.id),
        ).resolves.toBeNull();
        // Its hash goes with it, so the same source can be saved again.
        await expect(
          stores.content.nextRevisionSlot(
            "content-item-1",
            unused.contentHash,
          ),
        ).resolves.toEqual({ revisionNumber: 5, sourceAlreadySaved: false });

        // An item's only revision stays, used or not.
        await stores.content.createItem({
          id: "content-item-alone",
          ownerUserId: "instructor-1",
          sourceFormat: "markdown",
          title: "Alone",
          createdAt: NOW,
        });
        await lessonRevision("rev-alone", 1, {}, "content-item-alone");
        await expect(remove("rev-alone")).resolves.toBe(false);
      });
    });

    test("a theory revision stays while one of its owner's lessons froze it", async () => {
      await withStorage(async ({ stores }) => {
        const { instructor } = await createCourseSlice(stores);
        const stranger = await createUser(stores, "author-2");
        const theoryRevision = async (id: string, revisionNumber: number) =>
          stores.content.createRevision({
            id,
            itemId: "theory-item",
            revisionNumber,
            details: "",
            sourceFormat: "mm0",
            sourceText: `sort ${id.replaceAll("-", "_")};`,
            contentHash: `sha256:${id}`,
            compiled: { exercises: [] },
            systemOrigins: {},
            createdById: instructor.id,
            createdAt: NOW,
          });
        const lessonNaming = async (
          id: string,
          owner: string,
          pinned: string,
        ) => {
          await stores.content.createItem({
            id: `${id}-item`,
            ownerUserId: owner,
            sourceFormat: "markdown",
            title: id,
            createdAt: NOW,
          });
          await stores.content.createRevision({
            id,
            itemId: `${id}-item`,
            revisionNumber: 1,
            details: "",
            sourceFormat: "markdown",
            sourceText: `# ${id}`,
            contentHash: `sha256:${id}`,
            compiled: { exercises: [] },
            systemOrigins: {
              hosted: {
                hash: "sha256:x",
                src: `/content/revisions/${pinned}/theory.mm0`,
              },
            },
            createdById: owner,
            createdAt: NOW,
          });
        };

        await stores.content.createItem({
          id: "theory-item",
          ownerUserId: instructor.id,
          sourceFormat: "mm0",
          title: "Course logic",
          createdAt: NOW,
        });
        await theoryRevision("theory-1", 1);
        await theoryRevision("theory-2", 2);
        await theoryRevision("theory-3", 3);
        // The owner's lesson froze theory-2. A stranger's froze theory-3
        // while it was shared: they keep their own copy of the text.
        await lessonNaming("own-lesson", instructor.id, "theory-2");
        await lessonNaming("their-lesson", stranger.id, "theory-3");

        const remove = (id: string) =>
          stores.content.deleteUnusedRevision({
            hostedAt: {
              ownerUserId: instructor.id,
              path: `/content/revisions/${id}/theory.mm0`,
            },
            id,
          });

        await expect(remove("theory-2")).resolves.toBe(false);
        await expect(remove("theory-3")).resolves.toBe(true);
        await expect(remove("theory-1")).resolves.toBe(true);
        await expect(
          stores.content.getRevision("theory-2"),
        ).resolves.not.toBeNull();
      });
    });

    test("assignments can be published by content revision ID", async () => {
      await withStorage(async ({ stores }) => {
        const { assignment, instructor } =
          await createAssignmentSlice(stores);
        const published = await stores.assignments.publish({
          actorId: instructor.id,
          contentRevisionId: assignment.contentRevisionId,
          id: assignment.id,
          publishedAt: NOW,
          versionId: "assignment-content-version-1",
        });

        if (published === null) {
          throw new Error("Expected assignment to be published.");
        }

        expect(assignment.state).toBe("draft");
        expect(assignment.description).toBe("Conditional proof practice.");
        expect(assignment.listed).toBe(true);
        expect(assignment.maxAttempts).toBe(1);
        expect(assignment.timeLimitMinutes).toBeNull();
        expect(published.state).toBe("published");
        expect(published.contentRevisionId).toBe(
          assignment.contentRevisionId,
        );
        expect(published.publishedAt).toBe(NOW);
        await expect(
          stores.assignments.listForCourse(assignment.courseId),
        ).resolves.toEqual([published]);
        await expect(
          stores.assignments.listContentVersions(assignment.id),
        ).resolves.toEqual([
          {
            actorId: instructor.id,
            assignmentId: assignment.id,
            contentRevisionId: assignment.contentRevisionId,
            effectiveAt: NOW,
            id: "assignment-content-version-1",
            // Publishing writes a version, not a note: nobody was asked what
            // changed, and the ledger says which version is the publication's
            // own by where it sits.
            note: "",
          },
        ]);

        // Published settings write the work-visibility pair, both columns.
        const scheduled = await stores.assignments.updatePublishedSettings({
          assignmentId: assignment.id,
          availableFrom: null,
          availableUntil: null,
          description: assignment.description,
          displayOrder: 0,
          dueAt: null,
          listed: true,
          maxAttempts: 1,
          timeLimitMinutes: null,
          title: assignment.title,
          updatedAt: NOW,
          workVisibility: "scheduled",
          workVisibleAt: "2030-01-01T00:00:00.000Z",
        });

        expect(assignment.workVisibility).toBe("with_grades");
        expect(scheduled?.workVisibility).toBe("scheduled");
        expect(
          (await stores.assignments.getById(assignment.id))?.workVisibleAt,
        ).toBe("2030-01-01T00:00:00.000Z");
      });
    });

    test("a course's assignments come back soonest due first, display order breaking ties", async () => {
      await withStorage(async ({ stores }) => {
        const { assignment, instructor } =
          await createAssignmentSlice(stores);
        const add = (
          id: string,
          displayOrder: number,
          dueAt: string | null,
        ) =>
          stores.assignments.create({
            id,
            courseId: assignment.courseId,
            contentRevisionId: assignment.contentRevisionId,
            title: id,
            description: "",
            assessmentMode: "graded",
            displayOrder,
            availableFrom: null,
            dueAt,
            availableUntil: null,
            gradesVisibleAt: null,
            workVisibility: "with_grades",
            workVisibleAt: null,
            listed: true,
            maxAttempts: 1,
            timeLimitMinutes: null,
            createdById: instructor.id,
            createdAt: NOW,
          });

        // assignment-1 is undated at display order 0. SQLite sorts a null
        // first, so the undated going last is the query's doing.
        await add("late", 0, "2030-03-01T00:00:00.000Z");
        await add("tied-second", 2, "2030-02-01T00:00:00.000Z");
        await add("tied-first", 1, "2030-02-01T00:00:00.000Z");
        await add("undated-second", 5, null);

        expect(
          (await stores.assignments.listForCourse(assignment.courseId)).map(
            (listed) => listed.id,
          ),
        ).toEqual([
          "tied-first",
          "tied-second",
          "late",
          assignment.id,
          "undated-second",
        ]);
      });
    });

    test("a calendar feed answers to its latest hash alone, and not once turned off", async () => {
      await withStorage(async ({ stores }) => {
        const { student } = await createAssignmentSlice(stores);
        const feeds = stores.calendarFeeds;

        await expect(feeds.getForUser(student.id)).resolves.toBeNull();
        await feeds.replace({
          createdAt: NOW,
          tokenHash: "hash-first",
          userId: student.id,
        });
        // A new link replaces the row: the first hash opens nothing now.
        await feeds.replace({
          createdAt: "2026-02-01T00:00:00.000Z",
          tokenHash: "hash-second",
          userId: student.id,
        });

        await expect(feeds.getByTokenHash("hash-first")).resolves.toBeNull();
        await expect(feeds.getByTokenHash("hash-second")).resolves.toEqual({
          createdAt: "2026-02-01T00:00:00.000Z",
          userId: student.id,
        });

        await feeds.delete(student.id);

        await expect(feeds.getForUser(student.id)).resolves.toBeNull();
        await expect(feeds.getByTokenHash("hash-second")).resolves.toBeNull();
      });
    });

    test("a student's overrides come back scoped to their course", async () => {
      await withStorage(async ({ stores }) => {
        const { assignment, instructor, student } =
          await createAssignmentSlice(stores);
        // A second course publishing the same revision, so the lookup has
        // something it must leave behind: an override is keyed by assignment
        // and student, and the course-wide read reaches it through a join that
        // either scopes correctly on both drivers or does not.
        const elsewhere = await stores.courses.create({
          id: "course-2",
          title: "Metalogic",
          createdById: instructor.id,
          createdAt: NOW,
        });
        const otherAssignment = await stores.assignments.create({
          id: "assignment-2",
          courseId: elsewhere.id,
          contentRevisionId: assignment.contentRevisionId,
          title: "Homework 1",
          description: "",
          assessmentMode: "graded",
          displayOrder: 0,
          availableFrom: null,
          dueAt: null,
          availableUntil: null,
          gradesVisibleAt: null,
          workVisibility: "with_grades",
          workVisibleAt: null,
          listed: true,
          maxAttempts: 1,
          timeLimitMinutes: null,
          createdById: instructor.id,
          createdAt: NOW,
        });
        const override = await stores.assignments.upsertOverride({
          id: "assignment-override-1",
          assignmentId: assignment.id,
          userId: student.id,
          availableFrom: null,
          dueAt: null,
          availableUntil: null,
          maxAttempts: 4,
          timeLimitMinutes: null,
          createdById: instructor.id,
          now: NOW,
        });

        await stores.assignments.upsertOverride({
          id: "assignment-override-2",
          assignmentId: otherAssignment.id,
          userId: student.id,
          availableFrom: null,
          dueAt: null,
          availableUntil: null,
          maxAttempts: 9,
          timeLimitMinutes: null,
          createdById: instructor.id,
          now: NOW,
        });
        // And one belonging to somebody else in the same course.
        await stores.assignments.upsertOverride({
          id: "assignment-override-3",
          assignmentId: assignment.id,
          userId: instructor.id,
          availableFrom: null,
          dueAt: null,
          availableUntil: null,
          maxAttempts: 2,
          timeLimitMinutes: null,
          createdById: instructor.id,
          now: NOW,
        });

        await expect(
          stores.assignments.listOverridesForCourseUser(
            assignment.courseId,
            student.id,
          ),
        ).resolves.toEqual([override]);
        await expect(
          stores.assignments.listOverridesForCourseUser(
            assignment.courseId,
            "user-1",
          ),
        ).resolves.toEqual([]);
      });
    });

    test("an accommodation and an override delete one student's row alone", async () => {
      await withStorage(async ({ stores }) => {
        const { assignment, instructor, student } =
          await createAssignmentSlice(stores);
        const perStudent = (userId: string) => ({
          courseId: assignment.courseId,
          createdById: instructor.id,
          now: NOW,
          userId,
        });

        // The instructor's rows are the neighbours a delete keyed on the
        // wrong column would take with it.
        for (const userId of [student.id, instructor.id]) {
          await stores.courses.upsertAccommodation({
            ...perStudent(userId),
            availableUntilExtensionMinutes: 0,
            dueAtExtensionMinutes: 60,
            extraAttempts: 1,
            id: `accommodation-${userId}`,
            timeLimitMultiplier: 1.5,
          });
          await stores.assignments.upsertOverride({
            assignmentId: assignment.id,
            availableFrom: null,
            availableUntil: null,
            createdById: instructor.id,
            dueAt: null,
            id: `override-${userId}`,
            maxAttempts: 4,
            now: NOW,
            timeLimitMinutes: null,
            userId,
          });
        }

        await expect(
          stores.courses.deleteAccommodation(assignment.courseId, student.id),
        ).resolves.toBe(true);
        await expect(
          stores.assignments.deleteOverride(assignment.id, student.id),
        ).resolves.toBe(true);
        // A second delete finds nothing, and says so.
        await expect(
          stores.courses.deleteAccommodation(assignment.courseId, student.id),
        ).resolves.toBe(false);
        await expect(
          stores.assignments.deleteOverride(assignment.id, student.id),
        ).resolves.toBe(false);

        await expect(
          stores.courses.getAccommodation(assignment.courseId, student.id),
        ).resolves.toBeNull();
        await expect(
          stores.assignments.getOverrideForAssignmentUser(
            assignment.id,
            student.id,
          ),
        ).resolves.toBeNull();
        await expect(
          stores.courses.getAccommodation(assignment.courseId, instructor.id),
        ).resolves.not.toBeNull();
        await expect(
          stores.assignments.getOverrideForAssignmentUser(
            assignment.id,
            instructor.id,
          ),
        ).resolves.not.toBeNull();
      });
    });

    test("scoring reads return a scope's rows in bulk, as sets", async () => {
      await withStorage(async ({ stores }) => {
        const { attempt, student } = await createAttemptSlice(stores);
        const other = await createUser(stores, "student-2");
        // Two submissions to one attempt in reverse id order of their
        // timestamps, and two evaluations on the first likewise: the reads
        // promise no order at all (the arithmetic sorts what it groups), so
        // the rows are compared by id below whichever way they came back.
        const late = await stores.assessment.appendSubmission({
          id: "submission-a",
          attemptId: attempt.id,
          userId: student.id,
          exerciseId: "cp",
          idempotencyKey: "idem-a",
          answer: answer(["Q"]),
          submittedAt: LATER,
        });
        const early = await stores.assessment.appendSubmission({
          id: "submission-b",
          attemptId: attempt.id,
          userId: student.id,
          exerciseId: "cp",
          idempotencyKey: "idem-b",
          answer: answer(["P"]),
          submittedAt: NOW,
        });
        const second = await stores.assessment.appendEvaluation({
          id: "evaluation-a",
          submissionId: early.id,
          evaluatorKind: "manual",
          checkerVersion: null,
          result: { status: "partial" },
          score: 0.5,
          maxScore: 1,
          createdAt: LATER,
        });
        const first = await stores.assessment.appendEvaluation({
          id: "evaluation-b",
          submissionId: early.id,
          evaluatorKind: "automatic",
          checkerVersion: "test",
          result: { status: "incorrect" },
          score: 0,
          maxScore: 1,
          createdAt: NOW,
        });
        // Another student's attempt on the same assignment: in scope when the
        // scope is everyone, out of it when the scope is one student.
        const otherAttempt = await stores.assessment.beginAttempt({
          id: "attempt-2",
          assignmentId: attempt.assignmentId,
          userId: other.id,
          openedAt: NOW,
          expiresAt: null,
          createdFrom: "student",
          maxAttempts: 1,
        });
        const otherSubmission = await stores.assessment.appendSubmission({
          id: "submission-c",
          attemptId: otherAttempt?.id ?? "",
          userId: other.id,
          exerciseId: "cp",
          idempotencyKey: "idem-c",
          answer: answer(["R"]),
          submittedAt: NOW,
        });
        const forScoring = ({
          attemptId,
          exerciseId,
          id,
          submittedAt,
          userId,
        }: typeof late) => ({
          attemptId,
          exerciseId,
          id,
          submittedAt,
          userId,
        });
        const everyone = { assignmentIds: [attempt.assignmentId] };
        const one = { ...everyone, userId: student.id };
        const byId = <T extends { readonly id: string }>(
          rows: readonly T[],
        ) => [...rows].sort((left, right) => left.id.localeCompare(right.id));

        if (otherAttempt === null) {
          throw new Error("Expected the second attempt to be created.");
        }

        expect(
          byId(await stores.assessment.listAttemptsForScoring(everyone)),
        ).toEqual(byId([attempt, otherAttempt]));
        await expect(
          stores.assessment.listAttemptsForScoring(one),
        ).resolves.toEqual([attempt]);
        expect(
          byId(await stores.assessment.listSubmissionsForScoring(everyone)),
        ).toEqual(byId([early, late, otherSubmission].map(forScoring)));
        expect(
          byId(await stores.assessment.listSubmissionsForScoring(one)),
        ).toEqual(byId([early, late].map(forScoring)));
        expect(
          byId(await stores.assessment.listEvaluationsForScoring(one)),
        ).toEqual(
          byId([first, second]).map(
            ({
              createdAt,
              evaluatorKind,
              id,
              score,
              submissionId,
              voidedAt,
            }) => ({
              createdAt,
              evaluatorKind,
              id,
              score,
              submissionId,
              voidedAt,
            }),
          ),
        );
        // The pages that show the work read whole rows, and in order: by
        // (submittedAt, id) and (createdAt, id), as the per-attempt reads do.
        await expect(
          stores.assessment.listSubmissionsForAssignment(
            attempt.assignmentId,
          ),
        ).resolves.toEqual([early, otherSubmission, late]);
        await expect(
          stores.assessment.listSubmissionsForAssignment(
            attempt.assignmentId,
            student.id,
          ),
        ).resolves.toEqual([early, late]);
        await expect(
          stores.assessment.listEvaluationsForAssignment(
            attempt.assignmentId,
            student.id,
          ),
        ).resolves.toEqual([first, second]);
        await expect(
          stores.assessment.listEvaluationsForAssignment(
            attempt.assignmentId,
            other.id,
          ),
        ).resolves.toEqual([]);
        // An empty scope is no query at all, and an assignment with nothing
        // in it is an empty list rather than a placeholder.
        await expect(
          stores.assessment.listAttemptsForScoring({ assignmentIds: [] }),
        ).resolves.toEqual([]);
        await expect(
          stores.assessment.listEvaluationsForScoring({
            assignmentIds: ["assignment-nowhere"],
          }),
        ).resolves.toEqual([]);
      });
    });

    test("a scope wider than one statement's parameters still comes back whole", async () => {
      await withStorage(async ({ stores }) => {
        const { assignment, instructor, student } =
          await createAssignmentSlice(stores);
        const ids: string[] = [assignment.id];

        // D1 allows 100 bound parameters per statement. A course of 120
        // assignments is the case the slicing exists for, and it should be
        // invisible from here: one list in, one list out, every row present.
        for (let index = 2; index <= 120; index += 1) {
          const extra = await stores.assignments.create({
            id: `assignment-${index}`,
            courseId: assignment.courseId,
            contentRevisionId: assignment.contentRevisionId,
            title: `Homework ${index}`,
            description: "",
            assessmentMode: "graded",
            displayOrder: index,
            availableFrom: null,
            dueAt: null,
            availableUntil: null,
            gradesVisibleAt: null,
            workVisibility: "with_grades",
            workVisibleAt: null,
            listed: true,
            maxAttempts: 1,
            timeLimitMinutes: null,
            createdById: instructor.id,
            createdAt: NOW,
          });

          ids.push(extra.id);
        }

        for (const [index, id] of ids.entries()) {
          await stores.assessment.beginAttempt({
            id: `attempt-${index}`,
            assignmentId: id,
            userId: student.id,
            openedAt: NOW,
            expiresAt: null,
            createdFrom: "student",
            maxAttempts: 1,
          });
          await stores.assignments.upsertLatePolicy({
            assignmentId: id,
            kind: "none",
            percentPenalty: 0,
            maxPercentPenalty: 0,
            graceMinutes: 0,
            createdById: instructor.id,
            now: NOW,
          });
        }

        const attempts = await stores.assessment.listAttemptsForScoring({
          assignmentIds: ids,
          userId: student.id,
        });
        const policies = await stores.assignments.listLatePolicies(ids);

        // Each slice comes back in its own order, so the whole is compared
        // as a set: the scoring arithmetic groups and sorts what it reads.
        expect(
          attempts.map((attempt) => attempt.assignmentId).sort(),
        ).toEqual([...ids].sort());
        expect(policies).toHaveLength(ids.length);
      });
    });

    test("an assignment's policies, excuses and overrides read in bulk", async () => {
      await withStorage(async ({ stores }) => {
        const { assignment, instructor, student } =
          await createAssignmentSlice(stores);
        const policy = await stores.assignments.upsertLatePolicy({
          assignmentId: assignment.id,
          kind: "percent_per_day",
          percentPenalty: 10,
          maxPercentPenalty: 50,
          graceMinutes: 15,
          createdById: instructor.id,
          now: NOW,
        });
        const excuse = await stores.assignments.excuseExercise({
          id: "excuse-1",
          assignmentId: assignment.id,
          exerciseId: "cp",
          actorId: instructor.id,
          reason: "",
          createdAt: NOW,
        });
        const override = await stores.assignments.upsertOverride({
          id: "assignment-override-1",
          assignmentId: assignment.id,
          userId: student.id,
          availableFrom: null,
          dueAt: LATER,
          availableUntil: null,
          maxAttempts: null,
          timeLimitMinutes: null,
          createdById: instructor.id,
          now: NOW,
        });
        const otherOverride = await stores.assignments.upsertOverride({
          id: "assignment-override-2",
          assignmentId: assignment.id,
          userId: instructor.id,
          availableFrom: null,
          dueAt: null,
          availableUntil: null,
          maxAttempts: 2,
          timeLimitMinutes: null,
          createdById: instructor.id,
          now: NOW,
        });

        await expect(
          stores.assignments.listLatePolicies([assignment.id, "nowhere"]),
        ).resolves.toEqual([policy]);
        await expect(
          stores.assignments.listExerciseExcusesForAssignments([
            assignment.id,
          ]),
        ).resolves.toEqual([excuse]);
        // Everyone's, in user order — the instructor's own sorts first.
        await expect(
          stores.assignments.listOverridesForScoring({
            assignmentIds: [assignment.id],
          }),
        ).resolves.toEqual([otherOverride, override]);
        await expect(
          stores.assignments.listOverridesForScoring({
            assignmentIds: [assignment.id],
            userId: student.id,
          }),
        ).resolves.toEqual([override]);
      });
    });

    test("an excuse is withdrawn once, stays on file, and frees its exercise to be excused again", async () => {
      await withStorage(async ({ stores }) => {
        const { assignment, instructor } =
          await createAssignmentSlice(stores);
        const excuse = await stores.assignments.excuseExercise({
          id: "excuse-1",
          assignmentId: assignment.id,
          exerciseId: "cp",
          actorId: instructor.id,
          reason: "Too hard.",
          createdAt: NOW,
        });

        expect(excuse.withdrawnAt).toBeNull();
        expect(excuse.withdrawnById).toBeNull();

        // While it is in force, the exercise cannot be excused a second time.
        await expect(
          stores.assignments.excuseExercise({
            id: "excuse-2",
            assignmentId: assignment.id,
            exerciseId: "cp",
            actorId: instructor.id,
            reason: "",
            createdAt: NOW,
          }),
        ).rejects.toThrow();

        const withdraw = {
          actorId: instructor.id,
          assignmentId: assignment.id,
          excuseId: excuse.id,
          withdrawnAt: LATER,
        };
        const withdrawn = {
          ...excuse,
          status: "withdrawn" as const,
          withdrawnAt: LATER,
          withdrawnById: instructor.id,
        };

        await expect(
          stores.assignments.withdrawExerciseExcuse(withdraw),
        ).resolves.toEqual(withdrawn);
        // Once only, and only on its own assignment.
        await expect(
          stores.assignments.withdrawExerciseExcuse(withdraw),
        ).resolves.toBeNull();

        const again = await stores.assignments.excuseExercise({
          id: "excuse-3",
          assignmentId: assignment.id,
          exerciseId: "cp",
          actorId: instructor.id,
          reason: "",
          createdAt: LATER,
        });

        await expect(
          stores.assignments.withdrawExerciseExcuse({
            ...withdraw,
            assignmentId: "elsewhere",
            excuseId: again.id,
          }),
        ).resolves.toBeNull();
        await expect(
          stores.assignments.listExerciseExcuses(assignment.id),
        ).resolves.toEqual([withdrawn, again]);
      });
    });

    test("evaluated work is known by its live evaluations, not by any ledger", async () => {
      await withStorage(async ({ stores }) => {
        const { attempt, student } = await createAttemptSlice(stores);

        await expect(
          stores.assessment.hasEvaluatedWork(attempt.assignmentId),
        ).resolves.toBe(false);

        const submission = await stores.assessment.appendSubmission({
          id: "submission-1",
          attemptId: attempt.id,
          userId: student.id,
          exerciseId: "cp",
          idempotencyKey: "idem-1",
          answer: answer(["P"]),
          submittedAt: NOW,
        });

        await expect(
          stores.assessment.hasEvaluatedWork(attempt.assignmentId),
        ).resolves.toBe(false);

        await stores.assessment.appendEvaluation({
          id: "evaluation-1",
          submissionId: submission.id,
          evaluatorKind: "automatic",
          checkerVersion: "test",
          result: { status: "correct" },
          score: 1,
          maxScore: 1,
          createdAt: NOW,
        });

        await expect(
          stores.assessment.hasEvaluatedWork(attempt.assignmentId),
        ).resolves.toBe(true);

        // A reset voids the attempt, and with it everything under it.
        await stores.assessment.voidAttempt({
          attemptId: attempt.id,
          assignmentId: attempt.assignmentId,
          userId: student.id,
          voidedAt: LATER,
          voidedById: student.id,
        });

        await expect(
          stores.assessment.hasEvaluatedWork(attempt.assignmentId),
        ).resolves.toBe(false);
      });
    });

    test("a manifest's points project out of the artifact without the rest of it", async () => {
      await withStorage(async ({ stores }) => {
        const { instructor, item } = await createContentRevision(stores);
        const store = async (id: string, compiled: JsonValue) =>
          stores.content.createRevision({
            id,
            itemId: item.id,
            revisionNumber: Number(id.slice(-1)),
            details: "",
            sourceFormat: "markdown",
            sourceText: id,
            contentHash: `sha256:${id}`,
            compiled,
            systemOrigins: {},
            createdById: instructor.id,
            createdAt: NOW,
          });

        await store("content-revision-2", {
          document: { nodes: [] },
          manifest: [
            { id: "q1", nominalPoints: 2, title: "First", render: {} },
            {
              id: "q2",
              nominalPoints: 0.5,
              randomBlock: { id: "pool", per: "attempt", title: "Pool" },
              render: {},
            },
          ],
        });
        await store("content-revision-3", {
          document: { nodes: [] },
          manifest: [],
        });
        await store("content-revision-4", { document: { nodes: [] } });

        await expect(
          stores.content.listManifestPoints([
            "content-revision-2",
            "content-revision-3",
            "content-revision-4",
            "content-revision-nowhere",
          ]),
        ).resolves.toEqual([
          {
            revisionId: "content-revision-2",
            manifestType: "array",
            position: 0,
            blockId: null,
            blockTitle: null,
            exerciseId: "q1",
            nominalPoints: 2,
            title: "First",
          },
          {
            revisionId: "content-revision-2",
            manifestType: "array",
            position: 1,
            blockId: "pool",
            blockTitle: "Pool",
            exerciseId: "q2",
            nominalPoints: 0.5,
            title: null,
          },
          {
            revisionId: "content-revision-3",
            manifestType: "array",
            position: null,
            blockId: null,
            blockTitle: null,
            exerciseId: null,
            nominalPoints: null,
            title: null,
          },
          {
            revisionId: "content-revision-4",
            manifestType: null,
            position: null,
            blockId: null,
            blockTitle: null,
            exerciseId: null,
            nominalPoints: null,
            title: null,
          },
        ]);
        await expect(stores.content.listManifestPoints([])).resolves.toEqual(
          [],
        );
      });
    });

    test("submissions and evaluations append to attempts", async () => {
      await withStorage(async ({ stores }) => {
        const { attempt, student } = await createAttemptSlice(stores);
        const submission = await stores.assessment.appendSubmission({
          id: "submission-1",
          attemptId: attempt.id,
          userId: student.id,
          idempotencyKey: "idem-1",
          answer: answer(["P → Q", "P", "Q"]),
          submittedAt: NOW,
        });
        const evaluation = await stores.assessment.appendEvaluation({
          id: "evaluation-1",
          submissionId: submission.id,
          evaluatorKind: "automatic",
          checkerVersion: "proof-service-test",
          result: { status: "correct" },
          score: 1,
          maxScore: 1,
          createdAt: NOW,
        });

        await expect(
          stores.assessment.getAttempt(attempt.id),
        ).resolves.toEqual(attempt);
        await expect(
          stores.assessment.listSubmissionsForAttempt(attempt.id),
        ).resolves.toEqual([submission]);
        await expect(
          stores.assessment.listEvaluationsForSubmission(submission.id),
        ).resolves.toEqual([evaluation]);
      });
    });

    test("LTI platforms and deployments can be registered and resolved", async () => {
      await withStorage(async ({ stores }) => {
        const platform = await stores.lti.createPlatform({
          id: "lti-platform-1",
          name: "Local Moodle",
          issuer: "https://lms.example.test",
          clientId: "client-1",
          authorizationEndpoint: "https://lms.example.test/auth",
          tokenEndpoint: "https://lms.example.test/token",
          jwksUri: "https://lms.example.test/jwks",
          createdAt: NOW,
        });
        const deployment = await stores.lti.createDeployment({
          id: "lti-deployment-1",
          platformId: platform.id,
          deploymentId: "deployment-1",
          name: "Main deployment",
          createdAt: NOW,
        });

        await expect(
          stores.lti.getPlatformByIssuerClientId(
            "https://lms.example.test",
            "client-1",
          ),
        ).resolves.toEqual(platform);
        await expect(
          stores.lti.listPlatformsByIssuer("https://lms.example.test"),
        ).resolves.toEqual([platform]);
        await expect(
          stores.lti.getDeployment(platform.id, "deployment-1"),
        ).resolves.toEqual(deployment);
        await expect(
          stores.lti.getDeployment(platform.id, "deployment-unknown"),
        ).resolves.toBeNull();
        await expect(
          stores.lti.createPlatform({
            id: "lti-platform-duplicate",
            name: "Duplicate",
            issuer: "https://lms.example.test",
            clientId: "client-1",
            authorizationEndpoint: "https://lms.example.test/auth",
            tokenEndpoint: "https://lms.example.test/token",
            jwksUri: "https://lms.example.test/jwks",
            createdAt: NOW,
          }),
        ).rejects.toThrow();

        // A platform registered without an audience has none, and an edit
        // reaches the settings without touching what identifies it.
        expect(platform.tokenAudience).toBeNull();

        const settings = {
          name: "Campus Brightspace",
          authorizationEndpoint: "https://lms.example.test/auth2",
          tokenEndpoint: "https://auth.example.test/token",
          tokenAudience: "https://api.example.test/token",
          jwksUri: "https://lms.example.test/jwks2",
        };

        await expect(
          stores.lti.updatePlatform({
            ...settings,
            id: platform.id,
            updatedAt: "2026-02-03T00:00:00.000Z",
          }),
        ).resolves.toEqual({
          ...platform,
          ...settings,
          updatedAt: "2026-02-03T00:00:00.000Z",
        });
        await expect(
          stores.lti.updatePlatform({
            ...settings,
            id: "lti-platform-unknown",
            updatedAt: NOW,
          }),
        ).resolves.toBeNull();

        const disabled = await stores.lti.setPlatformDisabled(
          platform.id,
          NOW,
          NOW,
        );

        expect(disabled?.disabledAt).toBe(NOW);
        expect(disabled?.tokenAudience).toBe(settings.tokenAudience);
        await expect(
          stores.lti.deleteDeployment(platform.id, deployment.id),
        ).resolves.toBe(true);
        await expect(
          stores.lti.listDeploymentsForPlatform(platform.id),
        ).resolves.toEqual([]);
      });
    });

    test("LTI contexts and resource links map to courses and assignments", async () => {
      await withStorage(async ({ stores }) => {
        const { assignment } = await createAssignmentSlice(stores);
        const platform = await stores.lti.createPlatform({
          id: "lti-platform-1",
          name: "Local Moodle",
          issuer: "https://lms.example.test",
          clientId: "client-1",
          authorizationEndpoint: "https://lms.example.test/auth",
          tokenEndpoint: "https://lms.example.test/token",
          jwksUri: "https://lms.example.test/jwks",
          createdAt: NOW,
        });
        const deployment = await stores.lti.createDeployment({
          id: "lti-deployment-1",
          platformId: platform.id,
          deploymentId: "deployment-1",
          name: "",
          createdAt: NOW,
        });
        const context = await stores.lti.createContext({
          id: "lti-context-1",
          deploymentId: deployment.id,
          contextId: "course-context-1",
          courseId: assignment.courseId,
          createdAt: NOW,
        });

        await expect(
          stores.lti.getContext(deployment.id, "course-context-1"),
        ).resolves.toEqual(context);
        // A second context on the same LMS names it once; a course nobody
        // launched into names nothing.
        await stores.lti.createContext({
          id: "lti-context-2",
          deploymentId: deployment.id,
          contextId: "course-context-2",
          courseId: assignment.courseId,
          createdAt: NOW,
        });
        await expect(
          stores.lti.listPlatformNamesForCourses([
            assignment.courseId,
            "course-never-launched",
          ]),
        ).resolves.toEqual([
          { courseId: assignment.courseId, platformName: "Local Moodle" },
        ]);

        const seen = await stores.lti.upsertResourceLink({
          id: "lti-resource-link-1",
          contextId: context.id,
          resourceLinkId: "resource-link-1",
          title: "Homework 1",
          agsLineItemUrl: null,
          now: NOW,
        });

        expect(seen.assignmentId).toBeNull();
        await expect(
          stores.lti.listResourceLinksForCourse(assignment.courseId),
        ).resolves.toEqual([seen]);

        const mapped = await stores.lti.setResourceLinkAssignment(
          seen.id,
          assignment.id,
          NOW,
        );

        expect(mapped?.assignmentId).toBe(assignment.id);

        // A later launch refreshes the platform-owned fields without
        // disturbing the assignment mapping an instructor created.
        const refreshed = await stores.lti.upsertResourceLink({
          id: "lti-resource-link-ignored",
          contextId: context.id,
          resourceLinkId: "resource-link-1",
          title: "Homework 1 (renamed)",
          agsLineItemUrl: "https://lms.example.test/line-items/1",
          now: "2026-01-03T03:04:05.000Z",
        });

        expect(refreshed.id).toBe(seen.id);
        expect(refreshed.assignmentId).toBe(assignment.id);
        expect(refreshed.title).toBe("Homework 1 (renamed)");
        // The course's list keeps a linked activity, so the instructor can
        // see what it opens and change it.
        await expect(
          stores.lti.listResourceLinksForCourse(assignment.courseId),
        ).resolves.toEqual([refreshed]);

        // Both claims are optional per launch; a launch that omits them (an
        // instructor preview, AGS toggled off for a role) must not erase what
        // an earlier launch captured.
        const sparse = await stores.lti.upsertResourceLink({
          id: "lti-resource-link-ignored-2",
          contextId: context.id,
          resourceLinkId: "resource-link-1",
          title: "",
          agsLineItemUrl: null,
          now: "2026-01-04T03:04:05.000Z",
        });

        expect(sparse.id).toBe(seen.id);
        expect(sparse.title).toBe("Homework 1 (renamed)");
        expect(sparse.agsLineItemUrl).toBe(
          "https://lms.example.test/line-items/1",
        );
      });
    });

    test("LTI grade jobs queue atomically and are claimed exactly once", async () => {
      await withStorage(async ({ stores }) => {
        const { assignment, student } = await createAssignmentSlice(stores);
        const platform = await stores.lti.createPlatform({
          id: "lti-platform-1",
          name: "Local Moodle",
          issuer: "https://lms.example.test",
          clientId: "client-1",
          authorizationEndpoint: "https://lms.example.test/auth",
          tokenEndpoint: "https://lms.example.test/token",
          jwksUri: "https://lms.example.test/jwks",
          createdAt: NOW,
        });
        const deployment = await stores.lti.createDeployment({
          id: "lti-deployment-1",
          platformId: platform.id,
          deploymentId: "deployment-1",
          name: "",
          createdAt: NOW,
        });

        await expect(
          stores.lti.getDeploymentById(deployment.id),
        ).resolves.toEqual(deployment);

        const context = await stores.lti.createContext({
          id: "lti-context-1",
          deploymentId: deployment.id,
          contextId: "course-context-1",
          courseId: assignment.courseId,
          createdAt: NOW,
        });
        const link = await stores.lti.upsertResourceLink({
          id: "lti-resource-link-1",
          contextId: context.id,
          resourceLinkId: "resource-link-1",
          title: "Homework 1",
          agsLineItemUrl: "https://lms.example.test/line-items/1",
          now: NOW,
        });

        await stores.lti.setResourceLinkAssignment(
          link.id,
          assignment.id,
          NOW,
        );
        await expect(
          stores.lti.listResourceLinksForAssignment(assignment.id),
        ).resolves.toMatchObject([{ id: link.id }]);

        // The score write and its outbox row land in one transaction.
        await stores.scores.upsertAssignmentScoreWithGradeJobs(
          {
            assignmentId: assignment.id,
            userId: student.id,
            score: 3,
            maxScore: 5,
            status: "partial",
            calculatedAt: NOW,
          },
          [
            {
              id: "grade-job-1",
              resourceLinkId: link.id,
              userId: student.id,
              score: 3,
              maxScore: 5,
              scoreTimestamp: NOW,
              now: NOW,
            },
          ],
        );

        const stored = await stores.scores.getAssignmentScore(
          assignment.id,
          student.id,
        );

        expect(stored?.score).toBe(3);

        // Concurrent processors can never claim the same job.
        const [claimA, claimB] = await Promise.all([
          stores.lti.claimDueGradeJobs(NOW, "2026-01-01T00:00:00.000Z", 10),
          stores.lti.claimDueGradeJobs(NOW, "2026-01-01T00:00:00.000Z", 10),
        ]);
        const claimed = [...claimA, ...claimB];

        expect(claimed).toHaveLength(1);
        expect(claimed[0]?.status).toBe("sending");
        expect(claimed[0]?.score).toBe(3);

        // A score change while the job is in flight re-points the row at the
        // newer value; the in-flight completion must not bury it.
        const superseded = await stores.lti.enqueueGradeJob({
          id: "grade-job-ignored",
          resourceLinkId: link.id,
          userId: student.id,
          score: 5,
          maxScore: 5,
          scoreTimestamp: "2026-01-02T04:04:05.000Z",
          now: "2026-01-02T04:04:05.000Z",
        });

        expect(superseded?.id).toBe("grade-job-1");
        expect(superseded?.status).toBe("pending");
        await expect(
          stores.lti.completeGradeJob("grade-job-1", NOW, NOW),
        ).resolves.toBeNull();

        // An enqueue carrying an older score timestamp than the row lost a
        // refresh race; it must not re-point the fresher queued value.
        await expect(
          stores.lti.enqueueGradeJob({
            id: "grade-job-stale",
            resourceLinkId: link.id,
            userId: student.id,
            score: 1,
            maxScore: 5,
            scoreTimestamp: NOW,
            now: "2026-01-02T04:04:06.000Z",
          }),
        ).resolves.toBeNull();
        await expect(
          stores.lti.getGradeJob(link.id, student.id),
        ).resolves.toMatchObject({ id: "grade-job-1", score: 5 });

        const [reclaimed] = await stores.lti.claimDueGradeJobs(
          "2026-01-02T04:04:05.000Z",
          "2026-01-01T00:00:00.000Z",
          10,
        );

        expect(reclaimed?.score).toBe(5);

        const completed = await stores.lti.completeGradeJob(
          "grade-job-1",
          reclaimed?.updatedAt ?? "",
          "2026-01-02T04:05:05.000Z",
        );

        expect(completed?.status).toBe("complete");

        // A clear — no score, the student's work having been voided —
        // re-points the row like any score and reads back as null.
        await expect(
          stores.lti.enqueueGradeJob({
            id: "grade-job-ignored-clear",
            resourceLinkId: link.id,
            userId: student.id,
            score: null,
            maxScore: 5,
            scoreTimestamp: "2026-01-02T04:30:00.000Z",
            now: "2026-01-02T04:30:00.000Z",
          }),
        ).resolves.toMatchObject({
          id: "grade-job-1",
          score: null,
          status: "pending",
        });

        // Failures schedule a retry or park the job as permanently failed.
        await stores.lti.enqueueGradeJob({
          id: "grade-job-ignored-2",
          resourceLinkId: link.id,
          userId: student.id,
          score: 4,
          maxScore: 5,
          scoreTimestamp: "2026-01-02T05:04:05.000Z",
          now: "2026-01-02T05:04:05.000Z",
        });

        const [flight] = await stores.lti.claimDueGradeJobs(
          "2026-01-02T05:04:05.000Z",
          "2026-01-01T00:00:00.000Z",
          10,
        );
        const retried = await stores.lti.failGradeJob({
          id: flight?.id ?? "",
          claimedAt: flight?.updatedAt ?? "",
          attemptCount: 1,
          reason: "lms_rejected",
          detail: "HTTP 503",
          nextAttemptAt: "2026-01-02T05:09:05.000Z",
          now: "2026-01-02T05:04:06.000Z",
        });

        expect(retried?.status).toBe("pending");
        expect(retried?.attemptCount).toBe(1);
        // Not due yet, so a claim before next_attempt_at finds nothing.
        await expect(
          stores.lti.claimDueGradeJobs(
            "2026-01-02T05:05:05.000Z",
            "2026-01-01T00:00:00.000Z",
            10,
          ),
        ).resolves.toEqual([]);

        const [dueAgain] = await stores.lti.claimDueGradeJobs(
          "2026-01-02T05:09:05.000Z",
          "2026-01-01T00:00:00.000Z",
          10,
        );
        const parked = await stores.lti.failGradeJob({
          id: dueAgain?.id ?? "",
          claimedAt: dueAgain?.updatedAt ?? "",
          attemptCount: 2,
          reason: "lms_rejected",
          detail: "HTTP 403",
          nextAttemptAt: null,
          now: "2026-01-02T05:09:06.000Z",
        });

        expect(parked?.status).toBe("failed");
        await expect(
          stores.lti.listGradeJobsForCourse(assignment.courseId, "failed"),
        ).resolves.toMatchObject([
          {
            id: "grade-job-1",
            lastErrorDetail: "HTTP 403",
            lastFailureReason: "lms_rejected",
          },
        ]);

        // An instructor retry resets the failed job for a fresh delivery.
        const reset = await stores.lti.retryGradeJob(
          "grade-job-1",
          "2026-01-02T06:04:05.000Z",
        );

        expect(reset?.status).toBe("pending");
        expect(reset?.attemptCount).toBe(0);

        // Stale `sending` rows abandoned by a dead worker are reclaimable.
        await stores.lti.claimDueGradeJobs(
          "2026-01-02T06:04:05.000Z",
          "2026-01-01T00:00:00.000Z",
          10,
        );
        const [rescued] = await stores.lti.claimDueGradeJobs(
          "2026-01-02T07:04:05.000Z",
          "2026-01-02T06:30:00.000Z",
          10,
        );

        expect(rescued?.id).toBe("grade-job-1");

        // A claim is owned: after the row is re-pointed and claimed again,
        // the first claimant's completion (or failure) must not land even
        // though the row is `sending` again.
        await stores.lti.enqueueGradeJob({
          id: "grade-job-ignored-3",
          resourceLinkId: link.id,
          userId: student.id,
          score: 5,
          maxScore: 5,
          scoreTimestamp: "2026-01-02T08:00:00.000Z",
          now: "2026-01-02T08:00:00.000Z",
        });

        const [secondClaim] = await stores.lti.claimDueGradeJobs(
          "2026-01-02T08:00:01.000Z",
          "2026-01-01T00:00:00.000Z",
          10,
        );

        await expect(
          stores.lti.completeGradeJob(
            "grade-job-1",
            rescued?.updatedAt ?? "",
            "2026-01-02T08:00:02.000Z",
          ),
        ).resolves.toBeNull();
        await expect(
          stores.lti.failGradeJob({
            id: "grade-job-1",
            claimedAt: rescued?.updatedAt ?? "",
            attemptCount: 1,
            reason: "lms_rejected",
            detail: "HTTP 503",
            nextAttemptAt: "2026-01-02T08:05:00.000Z",
            now: "2026-01-02T08:00:02.000Z",
          }),
        ).resolves.toBeNull();
        await expect(
          stores.lti.completeGradeJob(
            "grade-job-1",
            secondClaim?.updatedAt ?? "",
            "2026-01-02T08:00:03.000Z",
          ),
        ).resolves.toMatchObject({ status: "complete", score: 5 });

        // A deferred delivery goes back to pending without spending retry
        // budget, and wakes when told to — or earlier once rescheduled.
        await stores.lti.enqueueGradeJob({
          id: "grade-job-ignored-4",
          resourceLinkId: link.id,
          userId: student.id,
          score: 4,
          maxScore: 5,
          scoreTimestamp: "2026-01-02T09:00:00.000Z",
          now: "2026-01-02T09:00:00.000Z",
        });

        const [toDefer] = await stores.lti.claimDueGradeJobs(
          "2026-01-02T09:00:01.000Z",
          "2026-01-01T00:00:00.000Z",
          10,
        );
        const deferred = await stores.lti.deferGradeJob(
          toDefer?.id ?? "",
          toDefer?.updatedAt ?? "",
          "2026-01-02T12:00:00.000Z",
          "2026-01-02T09:00:02.000Z",
        );

        expect(deferred?.status).toBe("pending");
        expect(deferred?.attemptCount).toBe(0);
        await expect(
          stores.lti.claimDueGradeJobs(
            "2026-01-02T10:00:00.000Z",
            "2026-01-02T09:30:00.000Z",
            10,
          ),
        ).resolves.toEqual([]);

        await stores.lti.rescheduleGradeJobsForAssignment(
          assignment.id,
          "2026-01-02T10:30:00.000Z",
        );

        const [rescheduled] = await stores.lti.claimDueGradeJobs(
          "2026-01-02T10:30:00.000Z",
          "2026-01-02T10:00:00.000Z",
          10,
        );

        expect(rescheduled?.id).toBe("grade-job-1");

        // Re-pointing a link at a different assignment clears its outbox.
        await stores.lti.deleteGradeJobsForResourceLink(link.id);
        await expect(
          stores.lti.getGradeJob(link.id, student.id),
        ).resolves.toBeNull();

        // A score projection computed from older data than the stored row
        // must not regress it.
        await expect(
          stores.scores.upsertAssignmentScoreWithGradeJobs(
            {
              assignmentId: assignment.id,
              userId: student.id,
              score: 1,
              maxScore: 5,
              status: "partial",
              calculatedAt: "2026-01-01T00:00:00.000Z",
            },
            [],
          ),
        ).resolves.toMatchObject({ score: 3, calculatedAt: NOW });
      });
    });

    test("LTI subjects resolve per platform for grade passback", async () => {
      await withStorage(async ({ stores }) => {
        const user = await createUser(stores, "user-lti");

        await stores.lti.createPlatform({
          id: "lti-platform-1",
          name: "Local Moodle",
          issuer: "https://lms.example.test",
          clientId: "client-1",
          authorizationEndpoint: "https://lms.example.test/auth",
          tokenEndpoint: "https://lms.example.test/token",
          jwksUri: "https://lms.example.test/jwks",
          createdAt: NOW,
        });
        await stores.users.createExternalIdentity({
          id: "identity-lti-1",
          userId: user.id,
          provider: "lti",
          providerSubject: "lti-platform-1:sub-abc",
          createdAt: NOW,
        });

        await expect(
          stores.users.getLtiSubject(user.id, "lti-platform-1"),
        ).resolves.toBe("sub-abc");
        await expect(
          stores.users.getLtiSubject(user.id, "lti-platform-other"),
        ).resolves.toBeNull();

        // The bulk read is the same answer per user: an entry for each who
        // has an identity on the platform, none for those who do not.
        const native = await createUser(stores, "user-native");

        await stores.users.createExternalIdentity({
          id: "identity-native-1",
          userId: native.id,
          provider: "native",
          providerSubject: "user-native@example.test",
          createdAt: NOW,
        });
        await expect(
          stores.users.listLtiSubjects(
            [user.id, native.id, "user-missing"],
            "lti-platform-1",
          ),
        ).resolves.toEqual(new Map([[user.id, "sub-abc"]]));
        await expect(
          stores.users.listLtiSubjects([user.id], "lti-platform-other"),
        ).resolves.toEqual(new Map());

        // Of two identities on one platform, both reads take the one linked
        // last, whatever order the rows were written in or sort in.
        for (const [sub, createdAt] of [
          ["sub-aaa", "2026-01-03T00:00:00.000Z"],
          ["sub-zzz", "2025-12-31T00:00:00.000Z"],
        ] as const) {
          await stores.users.createExternalIdentity({
            id: `identity-${sub}`,
            userId: user.id,
            provider: "lti",
            providerSubject: `lti-platform-1:${sub}`,
            createdAt,
          });
        }

        await expect(
          stores.users.getLtiSubject(user.id, "lti-platform-1"),
        ).resolves.toBe("sub-aaa");
        await expect(
          stores.users.listLtiSubjects([user.id], "lti-platform-1"),
        ).resolves.toEqual(new Map([[user.id, "sub-aaa"]]));
      });
    });

    test("LTI deep link requests are single-use and expire", async () => {
      await withStorage(async ({ stores }) => {
        const { course, instructor } = await createCourseSlice(stores);
        const platform = await stores.lti.createPlatform({
          id: "lti-platform-1",
          name: "Local Moodle",
          issuer: "https://lms.example.test",
          clientId: "client-1",
          authorizationEndpoint: "https://lms.example.test/auth",
          tokenEndpoint: "https://lms.example.test/token",
          jwksUri: "https://lms.example.test/jwks",
          createdAt: NOW,
        });
        const deployment = await stores.lti.createDeployment({
          id: "lti-deployment-1",
          platformId: platform.id,
          deploymentId: "deployment-1",
          name: "",
          createdAt: NOW,
        });

        await stores.lti.createDeepLinkRequest({
          tokenHash: "deep-link-hash-1",
          platformId: platform.id,
          deploymentId: deployment.id,
          courseId: course.id,
          userId: instructor.id,
          returnUrl: "https://lms.example.test/deep-link-return",
          data: "opaque-data",
          createdAt: NOW,
          expiresAt: "2026-01-02T03:34:05.000Z",
        });

        // A peek reads the pending request without spending it.
        const peeked = await stores.lti.getDeepLinkRequest(
          "deep-link-hash-1",
          NOW,
        );

        expect(peeked?.consumedAt).toBeNull();

        const consumed = await stores.lti.consumeDeepLinkRequest(
          "deep-link-hash-1",
          NOW,
        );

        expect(consumed?.returnUrl).toBe(
          "https://lms.example.test/deep-link-return",
        );
        expect(consumed?.data).toBe("opaque-data");
        await expect(
          stores.lti.consumeDeepLinkRequest("deep-link-hash-1", NOW),
        ).resolves.toBeNull();
        await expect(
          stores.lti.getDeepLinkRequest("deep-link-hash-1", NOW),
        ).resolves.toBeNull();

        await stores.lti.createDeepLinkRequest({
          tokenHash: "deep-link-hash-expired",
          platformId: platform.id,
          deploymentId: deployment.id,
          courseId: course.id,
          userId: instructor.id,
          returnUrl: "https://lms.example.test/deep-link-return",
          data: null,
          createdAt: NOW,
          expiresAt: NOW,
        });
        await expect(
          stores.lti.consumeDeepLinkRequest("deep-link-hash-expired", NOW),
        ).resolves.toBeNull();
      });
    });

    test("LTI login states are consumed exactly once", async () => {
      await withStorage(async ({ stores }) => {
        const platform = await stores.lti.createPlatform({
          id: "lti-platform-1",
          name: "Local Moodle",
          issuer: "https://lms.example.test",
          clientId: "client-1",
          authorizationEndpoint: "https://lms.example.test/auth",
          tokenEndpoint: "https://lms.example.test/token",
          jwksUri: "https://lms.example.test/jwks",
          createdAt: NOW,
        });

        await stores.lti.createLoginState({
          stateHash: "state-hash-1",
          nonceHash: "nonce-hash-1",
          platformId: platform.id,
          createdAt: NOW,
          expiresAt: "2026-01-02T03:14:05.000Z",
        });

        const [first, second] = await Promise.all([
          stores.lti.consumeLoginState("state-hash-1", NOW),
          stores.lti.consumeLoginState("state-hash-1", NOW),
        ]);
        const winners = [first, second].filter((state) => state !== null);

        expect(winners).toHaveLength(1);
        expect(winners[0]?.nonceHash).toBe("nonce-hash-1");
        await expect(
          stores.lti.consumeLoginState("state-hash-1", NOW),
        ).resolves.toBeNull();

        await stores.lti.createLoginState({
          stateHash: "state-hash-expired",
          nonceHash: "nonce-hash-expired",
          platformId: platform.id,
          createdAt: NOW,
          expiresAt: NOW,
        });
        await expect(
          stores.lti.consumeLoginState("state-hash-expired", NOW),
        ).resolves.toBeNull();
      });
    });

    test("LTI link challenges are single-use and discoverable while pending", async () => {
      await withStorage(async ({ stores }) => {
        const user = await createUser(stores, "user-1");
        const platform = await stores.lti.createPlatform({
          id: "lti-platform-1",
          name: "Local Moodle",
          issuer: "https://lms.example.test",
          clientId: "client-1",
          authorizationEndpoint: "https://lms.example.test/auth",
          tokenEndpoint: "https://lms.example.test/token",
          jwksUri: "https://lms.example.test/jwks",
          createdAt: NOW,
        });
        const challenge = await stores.lti.createLinkChallenge({
          tokenHash: "link-token-hash-1",
          platformId: platform.id,
          subject: "lms-subject-1",
          email: user.email,
          name: "Ada Lovelace",
          userId: user.id,
          createdAt: NOW,
          expiresAt: "2026-01-03T03:04:05.000Z",
        });

        await expect(
          stores.lti.getPendingLinkChallenge(
            platform.id,
            "lms-subject-1",
            user.id,
            NOW,
          ),
        ).resolves.toEqual(challenge);

        // Peeking by token does not consume the challenge.
        await expect(
          stores.lti.getLinkChallenge("link-token-hash-1", NOW),
        ).resolves.toEqual(challenge);
        await expect(
          stores.lti.getLinkChallenge("link-token-hash-1", NOW),
        ).resolves.toEqual(challenge);

        const consumed = await stores.lti.consumeLinkChallenge(
          "link-token-hash-1",
          NOW,
        );

        expect(consumed?.userId).toBe(user.id);
        await expect(
          stores.lti.consumeLinkChallenge("link-token-hash-1", NOW),
        ).resolves.toBeNull();
        await expect(
          stores.lti.getPendingLinkChallenge(
            platform.id,
            "lms-subject-1",
            user.id,
            NOW,
          ),
        ).resolves.toBeNull();

        // A withdrawn challenge (confirmation email never delivered) is gone
        // for both consumption and pending lookups.
        await stores.lti.createLinkChallenge({
          tokenHash: "link-token-hash-2",
          platformId: platform.id,
          subject: "lms-subject-2",
          email: user.email,
          name: "Ada Lovelace",
          userId: user.id,
          createdAt: NOW,
          expiresAt: "2026-01-03T03:04:05.000Z",
        });
        await stores.lti.deleteLinkChallenge("link-token-hash-2");
        await expect(
          stores.lti.consumeLinkChallenge("link-token-hash-2", NOW),
        ).resolves.toBeNull();
        await expect(
          stores.lti.getPendingLinkChallenge(
            platform.id,
            "lms-subject-2",
            user.id,
            NOW,
          ),
        ).resolves.toBeNull();
      });
    });

    test("a class's ledger rows write in bulk, each with its own jobs", async () => {
      await withStorage(async ({ stores }) => {
        const { assignment, instructor, student } =
          await createAssignmentSlice(stores);
        const platform = await stores.lti.createPlatform({
          id: "lti-platform-1",
          name: "Local Moodle",
          issuer: "https://lms.example.test",
          clientId: "client-1",
          authorizationEndpoint: "https://lms.example.test/auth",
          tokenEndpoint: "https://lms.example.test/token",
          jwksUri: "https://lms.example.test/jwks",
          createdAt: NOW,
        });
        const deployment = await stores.lti.createDeployment({
          id: "lti-deployment-1",
          platformId: platform.id,
          deploymentId: "deployment-1",
          name: "",
          createdAt: NOW,
        });
        const context = await stores.lti.createContext({
          id: "lti-context-1",
          deploymentId: deployment.id,
          contextId: "course-context-1",
          courseId: assignment.courseId,
          createdAt: NOW,
        });
        const link = await stores.lti.upsertResourceLink({
          id: "lti-resource-link-1",
          contextId: context.id,
          resourceLinkId: "resource-link-1",
          title: "Homework 1",
          agsLineItemUrl: "https://lms.example.test/line-items/1",
          now: NOW,
        });
        // Enough students that the scores span several statements and the
        // jobs several more — D1 caps a statement at 100 bound parameters,
        // and a row of either table binds a good few.
        const students = [student];

        for (let index = 2; index <= 40; index += 1) {
          students.push(await createUser(stores, `student-${index}`));
        }

        const score = (userId: string, points: number, at = NOW) => ({
          assignmentId: assignment.id,
          userId,
          score: points,
          maxScore: 5,
          status: "partial" as const,
          calculatedAt: at,
        });

        await stores.scores.upsertAssignmentScoresWithGradeJobs(
          students.map((member, index) => ({
            jobs: [
              {
                id: `grade-job-${index}`,
                resourceLinkId: link.id,
                userId: member.id,
                score: index,
                maxScore: 5,
                scoreTimestamp: NOW,
                now: NOW,
              },
            ],
            score: score(member.id, index),
          })),
        );

        const ledger = await stores.scores.listAssignmentScoresInScope({
          assignmentIds: [assignment.id],
        });

        expect(ledger).toHaveLength(students.length);
        expect(ledger.find((row) => row.userId === "student-33")?.score).toBe(
          32,
        );
        await expect(
          stores.scores.listAssignmentScoresInScope({
            assignmentIds: [assignment.id],
            userId: "student-7",
          }),
        ).resolves.toMatchObject([{ score: 6, userId: "student-7" }]);
        await expect(
          stores.lti.getGradeJob(link.id, "student-33"),
        ).resolves.toMatchObject({ score: 32, status: "pending" });

        // The race guard holds row by row: within one write, a stale stamp
        // leaves its row alone while a fresh one beside it lands.
        await stores.scores.upsertAssignmentScoresWithGradeJobs([
          { jobs: [], score: score(student.id, 4, LATER) },
          {
            jobs: [],
            score: score("student-2", 4, "2026-01-01T00:00:00.000Z"),
          },
        ]);
        await expect(
          stores.scores.getAssignmentScore(assignment.id, student.id),
        ).resolves.toMatchObject({ calculatedAt: LATER, score: 4 });
        await expect(
          stores.scores.getAssignmentScore(assignment.id, "student-2"),
        ).resolves.toMatchObject({ calculatedAt: NOW, score: 1 });

        // A score never commits apart from its jobs: a job the database
        // refuses takes the scores written with it down too.
        await expect(
          stores.scores.upsertAssignmentScoresWithGradeJobs([
            { jobs: [], score: score("student-3", 5, LATER) },
            {
              jobs: [
                {
                  id: "grade-job-orphan",
                  resourceLinkId: "lti-resource-link-missing",
                  userId: "student-4",
                  score: 5,
                  maxScore: 5,
                  scoreTimestamp: LATER,
                  now: LATER,
                },
              ],
              score: score("student-4", 5, LATER),
            },
          ]),
        ).rejects.toThrow();
        await expect(
          stores.scores.getAssignmentScore(assignment.id, "student-3"),
        ).resolves.toMatchObject({ calculatedAt: NOW, score: 2 });

        // And nothing to write is no statement at all.
        await expect(
          stores.scores.upsertAssignmentScoresWithGradeJobs([]),
        ).resolves.toBeUndefined();

        expect(instructor.id).toBe("instructor-1");
      });
    });

    test("a class's grade jobs enqueue in bulk, each row under its own guard", async () => {
      await withStorage(async ({ stores }) => {
        const { assignment, student } = await createAssignmentSlice(stores);
        const platform = await stores.lti.createPlatform({
          id: "lti-platform-1",
          name: "Local Moodle",
          issuer: "https://lms.example.test",
          clientId: "client-1",
          authorizationEndpoint: "https://lms.example.test/auth",
          tokenEndpoint: "https://lms.example.test/token",
          jwksUri: "https://lms.example.test/jwks",
          createdAt: NOW,
        });
        const deployment = await stores.lti.createDeployment({
          id: "lti-deployment-1",
          platformId: platform.id,
          deploymentId: "deployment-1",
          name: "",
          createdAt: NOW,
        });
        const context = await stores.lti.createContext({
          id: "lti-context-1",
          deploymentId: deployment.id,
          contextId: "course-context-1",
          courseId: assignment.courseId,
          createdAt: NOW,
        });
        const link = await stores.lti.upsertResourceLink({
          id: "lti-resource-link-1",
          contextId: context.id,
          resourceLinkId: "resource-link-1",
          title: "Homework 1",
          agsLineItemUrl: "https://lms.example.test/line-items/1",
          now: NOW,
        });
        // Enough students that the jobs span several statements — D1 caps a
        // statement at 100 bound parameters, and a job row binds thirteen.
        const students = [student];

        for (let index = 2; index <= 40; index += 1) {
          students.push(await createUser(stores, `student-${index}`));
        }

        const job = (
          id: string,
          userId: string,
          points: number,
          at = NOW,
        ) => ({
          id,
          resourceLinkId: link.id,
          userId,
          score: points,
          maxScore: 5,
          scoreTimestamp: at,
          now: at,
        });

        await stores.lti.enqueueGradeJobs(
          students.map((member, index) =>
            job(`grade-job-${index}`, member.id, index),
          ),
        );

        await expect(
          stores.lti.listGradeJobsForCourse(assignment.courseId, "pending"),
        ).resolves.toHaveLength(students.length);
        await expect(
          stores.lti.getGradeJob(link.id, "student-33"),
        ).resolves.toMatchObject({
          id: "grade-job-32",
          score: 32,
          status: "pending",
        });

        // The race guard holds row by row: within one write, a job carrying
        // an older score than its row leaves the row alone while a fresher
        // one beside it re-points its row.
        await stores.lti.enqueueGradeJobs([
          job("grade-job-fresh", student.id, 4, LATER),
          job("grade-job-stale", "student-2", 4, "2026-01-01T00:00:00.000Z"),
        ]);
        await expect(
          stores.lti.getGradeJob(link.id, student.id),
        ).resolves.toMatchObject({
          id: "grade-job-0",
          score: 4,
          scoreTimestamp: LATER,
        });
        await expect(
          stores.lti.getGradeJob(link.id, "student-2"),
        ).resolves.toMatchObject({ score: 1, scoreTimestamp: NOW });

        // One write is one transaction: a job the database refuses takes the
        // rows written with it down too.
        await expect(
          stores.lti.enqueueGradeJobs([
            job("grade-job-lost", "student-3", 5, LATER),
            {
              ...job("grade-job-orphan", "student-4", 5, LATER),
              resourceLinkId: "lti-resource-link-missing",
            },
          ]),
        ).rejects.toThrow();
        await expect(
          stores.lti.getGradeJob(link.id, "student-3"),
        ).resolves.toMatchObject({ score: 2, scoreTimestamp: NOW });

        // And nothing to write is no statement at all.
        await expect(
          stores.lti.enqueueGradeJobs([]),
        ).resolves.toBeUndefined();
      });
    });

    test("batched submission and evaluation failures roll back", async () => {
      await withStorage(async ({ stores }) => {
        const { attempt, student } = await createAttemptSlice(stores);
        const firstSubmission = await stores.assessment.appendSubmission({
          id: "submission-1",
          attemptId: attempt.id,
          userId: student.id,
          idempotencyKey: "idem-1",
          answer: answer(["P"]),
          submittedAt: NOW,
        });

        await stores.assessment.appendEvaluation({
          id: "evaluation-duplicate",
          submissionId: firstSubmission.id,
          evaluatorKind: "automatic",
          checkerVersion: "proof-service-test",
          result: { status: "incorrect" },
          score: 0,
          maxScore: 1,
          createdAt: NOW,
        });
        await expect(
          stores.assessment.appendSubmissionWithEvaluation(
            {
              id: "submission-rolled-back",
              attemptId: attempt.id,
              userId: student.id,
              idempotencyKey: "idem-rolled-back",
              answer: answer(["Q"]),
              submittedAt: NOW,
            },
            {
              id: "evaluation-duplicate",
              submissionId: "submission-rolled-back",
              evaluatorKind: "automatic",
              checkerVersion: "proof-service-test",
              result: { status: "correct" },
              score: 1,
              maxScore: 1,
              createdAt: NOW,
            },
          ),
        ).rejects.toThrow();

        const submissions = await stores.assessment.listSubmissionsForAttempt(
          attempt.id,
        );

        expect(submissions.map((submission) => submission.id)).toEqual([
          firstSubmission.id,
        ]);
      });
    });

    test("voids an attempt once, and opens nothing in its place", async () => {
      await withStorage(async ({ stores }) => {
        const { attempt, student } = await createAttemptSlice(stores);
        const input = {
          assignmentId: "assignment-1",
          attemptId: attempt.id,
          userId: student.id,
          voidedAt: LATER,
          voidedById: student.id,
        };

        const voided = await stores.assessment.voidAttempt(input);

        expect(voided).toMatchObject({
          id: attempt.id,
          status: "voided",
          voidReason: "reset",
          voidedAt: LATER,
          voidedById: student.id,
        });

        const after =
          await stores.assessment.listAttemptsForAssignment("assignment-1");

        expect(after.map((row) => row.id)).toEqual([attempt.id]);

        // The update is conditional on the attempt still being live, so of
        // two staff resetting it at once only one gets it back.
        await expect(
          stores.assessment.voidAttempt(input),
        ).resolves.toBeNull();
        await expect(
          stores.assessment.voidAttempt({
            ...input,
            assignmentId: "assignment-other",
            attemptId: "attempt-missing",
          }),
        ).resolves.toBeNull();
        await expect(
          stores.assessment.listAttemptsForAssignment("assignment-1"),
        ).resolves.toEqual(after);
      });
    });

    test("unpublish waits only on live attempts, and delete on any attempt", async () => {
      await withStorage(async ({ stores }) => {
        const { assignment, instructor, student } =
          await createAssignmentSlice(stores);
        await stores.assignments.publish({
          actorId: instructor.id,
          contentRevisionId: assignment.contentRevisionId,
          id: assignment.id,
          publishedAt: NOW,
          versionId: "assignment-content-version-1",
        });
        const attempt = await stores.assessment.beginAttempt({
          id: "attempt-1",
          assignmentId: assignment.id,
          userId: student.id,
          openedAt: NOW,
          expiresAt: null,
          createdFrom: "student",
          maxAttempts: 1,
        });

        if (attempt === null) {
          throw new Error("Expected attempt to be created.");
        }

        const unpublish = () =>
          stores.assignments.unpublish({
            id: assignment.id,
            resetAttempts: null,
            updatedAt: LATER,
          });

        // The check is in the statement that flips the state, so a student
        // opening an attempt meanwhile cannot be stranded on a draft.
        await expect(unpublish()).resolves.toBeNull();

        await stores.assessment.voidAttempt({
          assignmentId: assignment.id,
          attemptId: attempt.id,
          userId: student.id,
          voidedAt: LATER,
          voidedById: instructor.id,
        });

        await expect(unpublish()).resolves.toMatchObject({
          assignment: {
            id: assignment.id,
            publishedAt: null,
            state: "draft",
          },
          voidedAttempts: [],
        });

        // Deleting would cascade to the voided attempt and its work, so a
        // draft that was worked on stays.
        await expect(
          stores.assignments.delete({ id: assignment.id }),
        ).resolves.toBeNull();
        await expect(
          stores.assessment.listAttemptsForAssignment(assignment.id),
        ).resolves.toHaveLength(1);
      });
    });

    test("unpublish can void the live attempts in the same write", async () => {
      await withStorage(async ({ stores }) => {
        const { attempt, student } = await createAttemptSlice(stores);
        const assignment = await stores.assignments.getById(
          attempt.assignmentId,
        );

        if (assignment === null) {
          throw new Error("Expected the attempt's assignment.");
        }

        const unpublish = () =>
          stores.assignments.unpublish({
            id: assignment.id,
            resetAttempts: { voidedAt: LATER, voidedById: student.id },
            updatedAt: LATER,
          });

        // On a draft nothing happens: the voids are conditional on the same
        // published state the unpublish is.
        await expect(unpublish()).resolves.toBeNull();
        await expect(
          stores.assessment.getAttempt(attempt.id),
        ).resolves.toMatchObject({ status: "active" });

        await stores.assignments.publish({
          actorId: assignment.createdById,
          contentRevisionId: assignment.contentRevisionId,
          id: assignment.id,
          publishedAt: NOW,
          versionId: "assignment-content-version-1",
        });

        const unpublished = await unpublish();

        expect(unpublished?.assignment.state).toBe("draft");
        expect(unpublished?.voidedAttempts).toEqual([
          expect.objectContaining({
            id: attempt.id,
            status: "voided",
            voidReason: "reset",
            voidedAt: LATER,
            voidedById: student.id,
          }),
        ]);
        await expect(
          stores.assessment.getAttempt(attempt.id),
        ).resolves.toMatchObject({ status: "voided" });
      });
    });
  });
}
