"use client";

import * as React from "react";

import { toastApiError } from "@/lib/api/toast";
import type { MemberStandIn, StandInEndResponse } from "@/lib/api/types";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldContent, FieldDescription, FieldLabel } from "@/components/ui/field";

import { endStandInAction } from "./actions";
import { MovedTurns } from "./remove-member-dialog";

export function EndStandInDialog({
  standIn,
  onClose,
}: {
  /** The open stand-in, from the absent member's row. */
  standIn: MemberStandIn;
  onClose: () => void;
}) {
  const sam = standIn.stand_in_member.name;
  const raph = standIn.absent_member.name;
  const [leaves, setLeaves] = React.useState(standIn.created_stand_in_member);
  const [pending, setPending] = React.useState(false);
  const [outcome, setOutcome] = React.useState<StandInEndResponse | null>(null);

  async function confirmEnd() {
    setPending(true);
    try {
      const result = await endStandInAction(standIn.absent_member.id, leaves);
      if (result.ok) setOutcome(result.data);
      else toastApiError(result.error, "Couldn't end the stand-in.");
    } catch (error) {
      toastApiError(error, "Couldn't end the stand-in.");
    } finally {
      setPending(false);
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next && !pending) onClose();
      }}
    >
      <DialogContent showCloseButton={outcome !== null}>
        {outcome ? (
          <>
            <DialogHeader>
              <DialogTitle>Stand-in ended</DialogTitle>
              <DialogDescription>
                {outcome.stand_in.started
                  ? `${raph}'s turns from tomorrow are theirs again.`
                  : `It never started, so ${raph}'s turns stay with them.`}
                {outcome.stand_in_member_left ? ` ${sam} has left the house.` : ""}
              </DialogDescription>
            </DialogHeader>

            <div className="flex max-h-[50vh] flex-col gap-5 overflow-y-auto text-sm">
              <MovedTurns
                reassigned={outcome.reassigned_shifts}
                dropped={outcome.dropped_covers}
              />
              {outcome.reassigned_shifts.length === 0 && outcome.dropped_covers.length === 0 && (
                <p className="text-muted-foreground">Nothing else changed.</p>
              )}
            </div>

            <DialogFooter className="mt-2">
              <Button onClick={onClose}>Done</Button>
            </DialogFooter>
          </>
        ) : (
          <>
            <DialogHeader>
              <DialogTitle>
                End {sam}&apos;s stand-in for {raph}?
              </DialogTitle>
              <DialogDescription>
                {standIn.started
                  ? `${raph}'s turns from tomorrow go back to them. Today's turn and earlier ones stay with ${sam}.`
                  : `It hasn't started yet, so all of ${raph}'s turns stay with them.`}
              </DialogDescription>
            </DialogHeader>

            <Field orientation="horizontal">
              <input
                id="stand-in-leaves"
                type="checkbox"
                className="accent-primary mt-0.5 size-4 shrink-0"
                checked={leaves}
                onChange={(e) => setLeaves(e.target.checked)}
                disabled={pending}
              />
              <FieldContent>
                <FieldLabel htmlFor="stand-in-leaves">{sam} is leaving the house too</FieldLabel>
                <FieldDescription>
                  {sam} is removed from the house, which can&apos;t be undone. Any turns of their
                  own pass to the next person.
                </FieldDescription>
              </FieldContent>
            </Field>

            <DialogFooter>
              <Button variant="secondary" onClick={onClose} disabled={pending}>
                Cancel
              </Button>
              <Button loading={pending} onClick={confirmEnd}>
                End stand-in
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
