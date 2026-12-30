import { UserButton } from "@clerk/nextjs";
import UploadButton from "@/components/upload-button";
import {
  ShareFamilyLink,
  ShareUploadLink,
} from "@/components/share-upload-link";
import { PHOTO_ASPECT } from "@/lib/image-limits";
import NextImage from "next/image";
import { photoService } from "@/lib/server";
import DropdownButton from "@/components/dropdown-button";
import { Star } from "lucide-react";
import { cn } from "@/lib/utils";
import { AspectRatio } from "@/components/ui/aspect-ratio";

export default async function Home() {
  const data = await photoService.dashboard();

  return (
    <>
      <header className="flex w-full max-w-5xl flex-wrap items-center gap-x-6 gap-y-3">
        <p className="mr-auto text-xl sm:text-base">daily photo</p>
        {data && (
          <div className="order-last flex w-full justify-between gap-3 sm:order-none sm:w-auto sm:gap-6">
            <ShareFamilyLink />
            <ShareUploadLink />
          </div>
        )}
        <div className="flex gap-6">
          {data && <UploadButton />}
          <UserButton />
        </div>
      </header>
      {!data ? (
        <p>Admin access required.</p>
      ) : data.length > 0 ? (
        <div className="grid-cols grid gap-3 md:grid-cols-2 lg:grid-cols-4">
          {data.map(({ id, isActive }) => (
            <div key={id} className="relative w-72">
              <DropdownButton imageId={id} />
              <AspectRatio ratio={PHOTO_ASPECT}>
                <NextImage
                  src={`/api/images/${id}`}
                  alt="Image"
                  className={cn([
                    "rounded-md bg-white object-contain",
                    isActive && "p-[1px] ring-4 ring-blue-500",
                  ])}
                  fill
                />
              </AspectRatio>
              {isActive && (
                <div className="absolute left-1 top-1 rounded-full bg-blue-500 p-1 text-primary-foreground">
                  <Star className="h-4 w-4 fill-current" />
                </div>
              )}
            </div>
          ))}
        </div>
      ) : (
        <p className="italic">No images yet</p>
      )}
    </>
  );
}
