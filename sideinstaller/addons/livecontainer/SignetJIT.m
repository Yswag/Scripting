@import Foundation;
@import ObjectiveC;
@import UIKit;

static NSString *const SignetName = @"Signet";
static NSString *const ReplacedName = @"StikDebug";
static NSString *const SiblingName = @"StosDebug";
static NSString *const ProgressText = @"JIT acquisition will continue in StikDebug.";
static NSString *const SettingsTab = @"settings";

@protocol SignetHostTabs
+ (NSString *)selectedTab;
@end

static void (*originalOpenURL)(id, SEL, NSURL *, NSDictionary *, void (^)(BOOL));
static UIMenu *(*originalMenu)(id, SEL, NSString *, UIImage *, NSString *, UIMenuOptions, NSArray<UIMenuElement *> *);
static id (*originalMenuInit)(id, SEL, NSString *, UIImage *, NSString *, NSString *, UIMenuOptions, NSArray<UIMenuElement *> *);
static UIMenu *(*originalReplacing)(id, SEL, NSArray<UIMenuElement *> *);
static void (*originalSetText)(id, SEL, NSString *);
static id (*originalAttributed)(id, SEL, NSString *, NSDictionary *);
static id (*originalMutableAttributed)(id, SEL, NSString *, NSDictionary *);

static NSString *queryValue(NSURLComponents *components, NSString *name) {
  for (NSURLQueryItem *item in components.queryItems) {
    if ([item.name isEqualToString:name]) return item.value;
  }
  return nil;
}

static NSURL *signetURL(NSURL *url) {
  if ([url.scheme caseInsensitiveCompare:@"stikjit"] != NSOrderedSame) return url;
  if ([url.host caseInsensitiveCompare:@"enable-jit"] != NSOrderedSame) return url;
  NSURLComponents *request = [NSURLComponents componentsWithURL:url resolvingAgainstBaseURL:NO];
  NSString *identifier = queryValue(request, @"bundle-id");
  if (identifier.length == 0) return url;

  NSMutableArray<NSURLQueryItem *> *items = [NSMutableArray arrayWithObject:[NSURLQueryItem queryItemWithName:@"jit" value:identifier]];
  NSString *process = queryValue(request, @"pid");
  if (process.length > 0) [items addObject:[NSURLQueryItem queryItemWithName:@"pid" value:process]];

  NSURLComponents *target = [NSURLComponents new];
  target.scheme = @"scripting";
  target.host = @"run";
  target.path = @"/SideInstaller";
  target.queryItems = items;
  return target.URL ?: url;
}

static void openURL(id self, SEL command, NSURL *url, NSDictionary *options, void (^completion)(BOOL)) {
  originalOpenURL(self, command, signetURL(url), options, completion);
}

static void relabel(NSArray<UIMenuElement *> *children) {
  UIMenuElement *replaced = nil;
  BOOL isEnablerMenu = NO;
  for (UIMenuElement *child in children) {
    if ([child.title isEqualToString:ReplacedName]) replaced = child;
    if ([child.title isEqualToString:SiblingName]) isEnablerMenu = YES;
  }
  if (isEnablerMenu && [replaced respondsToSelector:@selector(setTitle:)]) [(UIAction *)replaced setTitle:SignetName];
}

static UIMenu *menu(id self, SEL command, NSString *title, UIImage *image, NSString *identifier, UIMenuOptions options, NSArray<UIMenuElement *> *children) {
  relabel(children);
  return originalMenu(self, command, title, image, identifier, options, children);
}

static id menuInit(id self, SEL command, NSString *title, UIImage *image, NSString *imageName, NSString *identifier, UIMenuOptions options, NSArray<UIMenuElement *> *children) {
  relabel(children);
  return originalMenuInit(self, command, title, image, imageName, identifier, options, children);
}

static UIMenu *replacing(id self, SEL command, NSArray<UIMenuElement *> *children) {
  relabel(children);
  return originalReplacing(self, command, children);
}

static void setText(id self, SEL command, NSString *text) {
  if ([text containsString:ProgressText]) {
    NSString *replacement = [ProgressText stringByReplacingOccurrencesOfString:ReplacedName withString:SignetName];
    text = [text stringByReplacingOccurrencesOfString:ProgressText withString:replacement];
  }
  originalSetText(self, command, text);
}

static BOOL settingsAreShowing(void) {
  if (!NSThread.isMainThread) return NO;
  Class host = NSClassFromString(@"LCUITweakHelper");
  if (![host respondsToSelector:@selector(selectedTab)]) return NO;
  return [[(Class<SignetHostTabs>)host selectedTab] isEqualToString:SettingsTab];
}

static NSString *settingsLabel(NSString *text) {
  if (text.length != ReplacedName.length || ![text isEqualToString:ReplacedName]) return text;
  return settingsAreShowing() ? SignetName : text;
}

static id attributed(id self, SEL command, NSString *text, NSDictionary *attributes) {
  return originalAttributed(self, command, settingsLabel(text), attributes);
}

static id mutableAttributed(id self, SEL command, NSString *text, NSDictionary *attributes) {
  return originalMutableAttributed(self, command, settingsLabel(text), attributes);
}

static void replaceMethod(Class owner, SEL selector, IMP replacement, void *original) {
  Method method = class_getInstanceMethod(owner, selector);
  if (method == NULL) return;
  *(IMP *)original = method_getImplementation(method);
  if (!class_addMethod(owner, selector, replacement, method_getTypeEncoding(method))) {
    method_setImplementation(method, replacement);
  }
}

__attribute__((constructor)) static void start(void) {
  replaceMethod(UIApplication.class, @selector(openURL:options:completionHandler:), (IMP)openURL, &originalOpenURL);
  replaceMethod(object_getClass(UIMenu.class), @selector(menuWithTitle:image:identifier:options:children:), (IMP)menu, &originalMenu);
  replaceMethod(UIMenu.class, NSSelectorFromString(@"initWithTitle:image:imageName:identifier:options:children:"), (IMP)menuInit, &originalMenuInit);
  replaceMethod(UIMenu.class, @selector(menuByReplacingChildren:), (IMP)replacing, &originalReplacing);
  replaceMethod(UITextView.class, @selector(setText:), (IMP)setText, &originalSetText);

  NSAttributedString *fixed = [[NSAttributedString alloc] initWithString:@"-" attributes:@{}];
  NSMutableAttributedString *editable = [[NSMutableAttributedString alloc] initWithString:@"-" attributes:@{}];
  replaceMethod(object_getClass(fixed), @selector(initWithString:attributes:), (IMP)attributed, &originalAttributed);
  replaceMethod(object_getClass(editable), @selector(initWithString:attributes:), (IMP)mutableAttributed, &originalMutableAttributed);
  [fixed release];
  [editable release];
}
