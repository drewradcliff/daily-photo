"use client";

import { useState } from "react";
import { Ellipsis } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "./ui/dropdown-menu";
import { deleteImage, setActive } from "@/app/actions";

export default function DropdownButton({ imageId }: { imageId: string }) {
  const [failed, setFailed] = useState(false);

  async function change(action: typeof setActive) {
    setFailed(false);
    try {
      setFailed(!(await action(imageId)));
    } catch {
      setFailed(true);
    }
  }

  return (
    <div className="absolute right-1 top-1 z-10">
      <DropdownMenu>
        <DropdownMenuTrigger aria-label="Photo options">
          <Ellipsis className="h-5 w-5 rounded-full bg-gray-200 text-gray-500" />
        </DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuItem onClick={() => change(setActive)}>
            Set Active
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => change(deleteImage)}>
            Delete
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {failed && (
        <p role="alert" className="bg-background p-1 text-sm">
          Change failed. Try again.
        </p>
      )}
    </div>
  );
}
