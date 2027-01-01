"use client";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { removePicture } from "@/features/accounts/actions";
import { ChangeGroup } from "@/features/changes/change-group";
import { Consequences, type Warning } from "@/features/changes/consequences";
import { useChange } from "@/features/changes/use-change";
import { ImageViewer } from "@/features/images/image-viewer";

type AccountPictureProps = {
  userId: string;
  /** Which picture the page is about. Null when they have none. */
  pictureVersion: string | null;
  /** Whose picture, for the dialog. */
  person: string;
  /** The same in short, to start a sentence. */
  name: string;
  /** What the dialog says. Null on their own account, where they can't remove it. */
  removal: { warnings: Warning[]; consequences: string[]; finalWord: string } | null;
};

/** The profile picture, which loads only on a click, and the button that removes it. */
export const AccountPicture = ({ userId, pictureVersion, person, name, removal }: AccountPictureProps) => {
  // The version when the dialog opened: the page can change under it.
  const { asking, place, ask, close, finish } = useChange<{ version: string }>();

  return (
    <Card title="Profile Picture">
      <ChangeGroup label="Profile Picture" place={place} className="flex flex-col gap-4">
        {pictureVersion ? (
          <>
            <ImageViewer
              // A newer picture starts closed: nobody asked to see that one.
              key={pictureVersion}
              address={`/accounts/${userId}/picture?version=${encodeURIComponent(pictureVersion)}`}
              returnTo={`/accounts/${userId}`}
              name="Profile Picture"
              thing="Picture"
            />
            {removal ? (
              <div>
                <Button variant="error" onClick={() => ask({ version: pictureVersion })}>
                  Remove Picture
                </Button>
              </div>
            ) : (
              <p className="text-pretty text-gray-900">This is your own account. Change your picture in the app.</p>
            )}
          </>
        ) : (
          <p className="text-gray-900">The account has no profile picture.</p>
        )}
      </ChangeGroup>
      {asking && removal && (
        <ConfirmDialog
          title="Remove Picture"
          about={person}
          finalWord={removal.finalWord}
          action="Remove Picture"
          variant="error"
          onConfirm={() =>
            finish(removePicture({ userId, pictureVersion: asking.version }), `${name} has no profile picture now.`)
          }
          onClose={close}
        >
          <Consequences warnings={removal.warnings} texts={removal.consequences} />
        </ConfirmDialog>
      )}
    </Card>
  );
};
