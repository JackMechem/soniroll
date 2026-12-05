/** The phone menu (the sidebar's full-screen drawer) is opened by the phone top bar's ☰, and by
    the same button in the phone side view's bar, which covers the top bar (FB-35). */
export const OPEN_PHONE_MENU_EVENT = "soniroll:open-phone-menu";

export function openPhoneMenu() {
  window.dispatchEvent(new Event(OPEN_PHONE_MENU_EVENT));
}
