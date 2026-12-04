"use client";

import * as React from "react";

import { toastApiError } from "@/lib/api/toast";
import type { DroppedMemberCover, MemberRemovalResponse, ReassignedShift } from "@/lib/api/types";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { formatLongDate } from "@/lib/date";

import { removeMemberAction } from "./actions";
import type { MemberRow } from "./data";

// Removing a member is deactivation, never a hard delete — but the point of this
// dialog is that it is never a SILENT reshuffle. The confirm step says what will
// happen in general; the DELETE response says what actually did, resolved to
// names, and the second step enumerates it: who inherited each turn, and which
// covers were handed back. The admin sees the consequence, not just the button.

/** A date-only "YYYY-MM-DD" from the API, rendered in the group's zone. UTC-parsed so the day never slips. */
export function formatDay(due_on: string): string {
  return formatLongDate(new Date(due_on));
}

export function countLabel(n: number, singular: string, plural: string): string {
  return `${n} ${n === 1 ? singular : plural}`;
}

export function RotaList({ children }: { children: React.ReactNode }) {
  return <ul className="flex flex-col gap-2">{children}</ul>;
}

// One consequence, as a clay chip on the quiet fill: what moved, and where to.
export function OutcomeRow({ title, detail }: { title: string; detail: string }) {
  return (
    <li className="bg-muted flex flex-col gap-0.5 rounded-xl p-3 shadow-xs">
      <span className="font-medium">{title}</span>
      <span className="text-muted-foreground">{detail}</span>
    </li>
  );
}

/** The turns and covers that moved, as removal and ending a stand-in both report them. */
export function MovedTurns({
  reassigned,
  dropped,
}: {
  reassigned: ReassignedShift[];
  dropped: DroppedMemberCover[];
}) {
  return (
    <>
      {reassigned.length > 0 && (
        <section>
          <h3 className="mb-2 font-medium">
            {countLabel(reassigned.length, "future turn reassigned", "future turns reassigned")}
          </h3>
          <RotaList>
            {reassigned.map((shift) => (
              <OutcomeRow
                key={`${shift.rota_id}-${shift.due_on}`}
                title={shift.rota_name}
                detail={`${formatDay(shift.due_on)} · now ${
                  shift.now_assigned_member_name ?? "no one, because the rota has no members left"
                }`}
              />
            ))}
          </RotaList>
        </section>
      )}

      {dropped.length > 0 && (
        <section>
          <h3 className="mb-2 font-medium">
            {countLabel(dropped.length, "cover released", "covers released")}
          </h3>
          <RotaList>
            {dropped.map((cover) => (
              <OutcomeRow
                key={cover.shift_id}
                title={cover.rota_name}
                detail={`${formatDay(cover.due_on)} · back to ${cover.reverts_to_member_name}`}
              />
            ))}
          </RotaList>
        </section>
      )}
    </>
  );
}

export function RemoveMemberDialog({
  member,
  onClose,
}: {
  member: MemberRow;
  onClose: () => void;
}) {
  const [pending, setPending] = React.useState(false);
  const [outcome, setOutcome] = React.useState<MemberRemovalResponse | null>(null);

  async function confirmRemoval() {
    setPending(true);
    try {
      const result = await removeMemberAction(member.id);
      if (result.ok) {
        setOutcome(result.data);
      } else {
        toastApiError(result.error, `Couldn't remove ${member.name}.`);
      }
    } catch (error) {
      // A non-ApiError failure (the API host unreachable, say) is re-thrown by the
      // action; catch it so the confirm dialog stays put with a toast rather than
      // surfacing an unhandled rejection.
      toastApiError(error, `Couldn't remove ${member.name}.`);
    } finally {
      setPending(false);
    }
  }

  const done = outcome !== null;

  return (
    <Dialog
      open
      onOpenChange={(next) => {
        // Never yank the dialog out from under an in-flight removal.
        if (!next && !pending) onClose();
      }}
    >
      <DialogContent showCloseButton={done}>
        {done ? (
          <>
            <DialogHeader>
              <DialogTitle>{member.name} removed</DialogTitle>
              <DialogDescription>Here is exactly what moved.</DialogDescription>
            </DialogHeader>

            <div className="flex max-h-[50vh] flex-col gap-5 overflow-y-auto text-sm">
              {outcome.ended_stand_in && (
                <p>
                  {outcome.ended_stand_in.stand_in_member.name}&apos;s stand-in for{" "}
                  {outcome.ended_stand_in.absent_member.name} has ended.
                </p>
              )}

              <MovedTurns
                reassigned={outcome.reassigned_shifts}
                dropped={outcome.dropped_covers}
              />

              {outcome.reassigned_shifts.length === 0 &&
                outcome.dropped_covers.length === 0 &&
                !outcome.ended_stand_in && (
                <p className="text-muted-foreground">
                  No future turns or covers were affected. Nothing else changed.
                </p>
              )}
            </div>

            <DialogFooter className="mt-2">
              <Button onClick={onClose}>Done</Button>
            </DialogFooter>
          </>
        ) : (
          <>
            <DialogHeader>
              <DialogTitle>Remove {member.name} from the house?</DialogTitle>
              <DialogDescription asChild>
                <div className="space-y-2">
                  <p>
                    Any future turns {member.name} was due to take pass to the next person in each
                    rota&apos;s order, and any shifts they&apos;d agreed to cover go back to whoever
                    they were covering for.
                  </p>
                  {member.rotaNames.length > 0 && (
                    <p>
                      They&apos;re currently on{" "}
                      <span className="text-foreground font-medium">{member.rotaNames.join(", ")}</span>.
                    </p>
                  )}
                  {member.standIn && (
                    <p>
                      {member.standIn.role === "absent"
                        ? `${member.standIn.stand_in_member.name}'s stand-in for ${member.name} ends first. ${member.standIn.stand_in_member.name} stays in the house.`
                        : `Their stand-in for ${member.standIn.absent_member.name} ends first, so ${member.standIn.absent_member.name}'s turns go back to them.`}
                    </p>
                  )}
                  <p>This can&apos;t be undone. There is no reactivating a member.</p>
                </div>
              </DialogDescription>
            </DialogHeader>

            <DialogFooter>
              <Button variant="secondary" onClick={onClose} disabled={pending}>
                Cancel
              </Button>
              <Button variant="destructive" loading={pending} onClick={confirmRemoval}>
                Remove {member.name}
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
