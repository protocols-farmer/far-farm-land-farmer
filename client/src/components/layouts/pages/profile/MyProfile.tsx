//src/components/pages/profile/MyProfile.tsx
"use client";

import React, { useState } from "react";
import { useMe } from "@/lib/features/auth/authQueries";
import ProfileHeader from "./ProfileHeader";
import ProfileForm from "./ProfileForm";
import ChangePasswordForm from "./ChangePasswordForm";
import DangerZone from "./DangerZone";
import ProfileCompletionBanner from "./ProfileCompletionBanner";
import AuthRequiredCard from "@/components/shared/AuthRequiredCard";

export default function MyProfilePage() {
  const { data: currentUser } = useMe();
  const [isEditing, setIsEditing] = useState(false);

  if (!currentUser) {
    return (
      <div className="container mx-auto py-20">
        <AuthRequiredCard
          title="Profile settings"
          actionText="to edit your profile"
          callbackUrl="/profile"
        />
      </div>
    );
  }

  // Every profile change needs a verified email (the API answers EMAIL_NOT_VERIFIED).
  const canEdit = currentUser.emailVerified;

  return (
    <div className="max-w-6xl mx-auto py-8 px-4">
      {isEditing && canEdit ? (
        <ProfileForm
          user={currentUser}
          onFinishedEditing={() => setIsEditing(false)}
        />
      ) : (
        <div className="space-y-12 animate-in fade-in duration-700">
          {/* 1. Completion banner */}
          <ProfileCompletionBanner
            user={currentUser}
            canEdit={canEdit}
            onEdit={() => setIsEditing(true)}
          />

          {/* 2. Hero identity */}
          <ProfileHeader
            user={currentUser}
            canEdit={canEdit}
            onEdit={() => setIsEditing(true)}
          />

          {/* 3. Account settings */}
          <div className="space-y-12 pt-12 border-t border-border/50">
            <ChangePasswordForm user={currentUser} />
            <DangerZone user={currentUser} />
          </div>
        </div>
      )}
    </div>
  );
}
